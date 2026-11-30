"""새 확인용(holdout2) 데이터의 원본을 정리해 holdout2/images/에 넣고 holdout2/manifest.csv를 만든다 (2026-11-30).

    python ml/data/build_holdout2.py --dry-run
    python ml/data/build_holdout2.py --collected-by 이름
    python ml/data/make_variants.py --manifest ml/data/holdout2/manifest.csv --versions all   # 변형 3종

입력 (git 제외):
    holdout2/raise_holdout2/png/raise_<id>.png, sources.csv   RAISE 125장 (학습·800장·2,000장과 겹치지 않음)
    holdout2/openimages/jpg/<id>.jpg, sources.csv             Open Images V4 validation 125장 (학습에 없는 출처)
    ../../holdout_kit/ais2_holdout2_ai/<생성기>/ai_hold2_NNN.*, log.jsonl   AI 250장

변환은 build_train.py와 같다 (Open Images는 COCO처럼 확대하지 않고 형식 순환만):
  - RAISE: build_dataset.convert_real (면적 1024x1024 Lanczos, PNG / JPEG q75 / JPEG q100 순환)
  - Open Images: 크기 그대로, 같은 형식 순환
  - AI: SDXL·FLUX 그대로 복사, SDXL-Lightning은 JPEG q75 4:2:0
ID: h2real_NNNN (RAISE 원본 ID 순 → Open Images ID 순), h2ai_NNNN (ai_hold2 번호 순).
"""
import argparse
import csv
import json
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image

from build_dataset import HEADER, REAL_FORMATS, REAL_LICENSE, REAL_SOURCE_URL, convert_real
from build_train import GEN_NAME, read_csv

DATA = Path(__file__).resolve().parent
H2 = DATA / "holdout2"
AI_DIR = DATA.parents[1] / "holdout_kit" / "ais2_holdout2_ai"
MANIFEST = H2 / "manifest.csv"
CATEGORIES = H2 / "categories.csv"


def plan_real(collected_by: str) -> list[dict]:
    raise_rows = sorted(read_csv(H2 / "raise_holdout2" / "sources.csv"), key=lambda r: r["original_id"])
    oi_rows = sorted(read_csv(H2 / "openimages" / "sources.csv"), key=lambda r: r["image_id"])
    srcs = [("raise", H2 / "raise_holdout2" / "png" / r["file"], r["category"], REAL_SOURCE_URL, REAL_LICENSE, r)
            for r in raise_rows]
    srcs += [("openimages", H2 / "openimages" / "jpg" / r["file"], "openimages", r["landing_url"],
              f"Open Images; {r['license']}; {r['author']}", r) for r in oi_rows]
    jobs = []
    for i, (kind, src, cat, url, lic, r) in enumerate(srcs, start=1):
        if not src.exists():
            sys.exit(f"{src} 없음 (sources.csv에는 있음)")
        ext, quality = REAL_FORMATS[(i - 1) % len(REAL_FORMATS)]
        sid = f"h2real_{i:04d}"
        jobs.append({"kind": kind, "src": src, "quality": quality, "category": cat, "oi_id": r.get("image_id"),
                     "row": {"image_id": f"{sid}_original", "source_id": sid, "label": "real", "version": "original",
                             "file_path": f"holdout2/images/real/{sid}_original.{ext}", "generator": "camera",
                             "source_url": url, "license": lic, "collected_by": collected_by}})
    print(f"실제 사진: {len(jobs)}장 (RAISE {len(raise_rows)}, Open Images {len(oi_rows)})")
    return jobs


def convert_as_is(job: dict, dest: Path) -> str:
    with Image.open(job["src"]) as im:
        im = im.convert("RGB")
        if job["quality"] is None:
            im.save(dest, "PNG")
            fmt = "PNG"
        else:
            im.save(dest, "JPEG", quality=job["quality"], subsampling=2)
            fmt = f"JPEG q{job['quality']} 4:2:0"
        return f"Open Images V4 validation {job['oi_id']}; {im.width}x{im.height} 크기 그대로; {fmt}"


def plan_ai(collected_by: str) -> list[dict]:
    log = {}
    for line in (AI_DIR / "log.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            log[r["image_id"]] = r  # 재생성으로 중복된 줄은 마지막 것
    jobs = []
    for i, (hid, r) in enumerate(sorted(log.items()), start=1):
        src = AI_DIR / r["file"]
        if not src.exists():
            sys.exit(f"{src} 없음 (log.jsonl에는 있음)")
        gen = GEN_NAME[r["generator"]]
        ext = ".jpg" if gen == "sdxl-lightning" else src.suffix.lower()
        sid = f"h2ai_{i:04d}"
        seed = r["seed"] if r.get("seed") is not None else "없음"
        jobs.append({"kind": "ai", "src": src, "gen": gen, "category": r["category"],
                     "row": {"image_id": f"{sid}_original", "source_id": sid, "label": "ai", "version": "original",
                             "file_path": f"holdout2/images/ai/{sid}_original{ext}", "generator": gen, "source_url": "",
                             "license": r["license"], "collected_by": collected_by,
                             "notes": f"{r['model_id']}; 원본 {src.name}; seed {seed}; prompt: {r['prompt']}"}})
    print(f"AI 이미지: {len(jobs)}장")
    return jobs


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--collected-by", default="")
    args = p.parse_args()

    if MANIFEST.exists():
        sys.exit(f"{MANIFEST.relative_to(DATA)}가 이미 있습니다. 다시 만들려면 holdout2/manifest.csv, categories.csv, "
                 "images/를 지우고 실행하세요.")
    jobs = plan_real(args.collected_by) + plan_ai(args.collected_by)
    if args.dry_run:
        cats = {}
        for j in jobs:
            key = (j["row"]["label"], j["category"], Path(j["row"]["file_path"]).suffix)
            cats[key] = cats.get(key, 0) + 1
        for k, v in sorted(cats.items()):
            print(" ", k, v)
        return

    rows = []
    for j in jobs:
        dest = DATA / j["row"]["file_path"]
        if dest.exists():
            sys.exit(f"{dest.relative_to(DATA)}가 이미 있습니다. holdout2/images/를 지우고 다시 실행하세요.")
        dest.parent.mkdir(parents=True, exist_ok=True)
        if j["kind"] == "raise":
            j["row"]["notes"] = convert_real(j, dest)
        elif j["kind"] == "openimages":
            j["row"]["notes"] = convert_as_is(j, dest)
        elif j["gen"] == "sdxl-lightning":
            with Image.open(j["src"]) as im:
                im.convert("RGB").save(dest, "JPEG", quality=75, subsampling=2)
            j["row"]["notes"] += "; Colab PNG → JPEG q75 4:2:0 (Cloudflare 출력 형식과 맞춤)"
        else:
            shutil.copyfile(j["src"], dest)
        rows.append({h: j["row"].get(h, "") for h in HEADER})

    with MANIFEST.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=HEADER, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    with CATEGORIES.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["source_id", "category"])
        w.writerows((j["row"]["source_id"], j["category"]) for j in jobs)
    print(f"{MANIFEST.relative_to(DATA)} {len(rows)}행, {CATEGORIES.relative_to(DATA)}\n")
    sys.exit(subprocess.call([sys.executable, str(DATA / "validate_manifest.py"), str(MANIFEST)]))


if __name__ == "__main__":
    main()
