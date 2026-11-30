"""AIDE 전이학습용 학습 데이터의 원본을 정리해 train/images/에 넣고 train/manifest.csv를 만든다 (2026-11-29).

    python ml/data/build_train.py --dry-run
    python ml/data/build_train.py --collected-by 이름
    python ml/data/make_variants.py --manifest ml/data/train/manifest.csv --versions all   # 변형 3종

입력 (git 제외):
    train/raise_train/png/raise_<id>.png, sources.csv    RAISE 150장 (기존 800장·확인용 2,000장과 겹치지 않음)
    train/coco_train/jpg/*.jpg, sources.csv              COCO test2017 150장 (coco_download.py, ND 라이선스 제외)
    ../../holdout_kit/ais2_train_ai/<생성기>/ai_train_NNN.*, log.jsonl   AI 300장

변환 (기존 800장 규칙을 따르되 아래만 다름):
  - RAISE: build_dataset.convert_real 그대로 (면적 1024x1024 Lanczos 축소, PNG / JPEG q75 / JPEG q100 순환)
  - COCO: 긴 변 640px 안팎이라 **확대하지 않는다** (확대 보간 흔적이 '실제'에만 생기는 것을 막음). 형식 순환은 같음
  - AI: SDXL·FLUX는 그대로 복사. SDXL-Lightning은 Cloudflare 출력(JPEG q75)과 같게 JPEG q75 4:2:0으로 저장
        (Cloudflare가 2026-11-20 SDXL 계열을 종료해 Colab diffusers로 만든 PNG라서. 실제 사진의 q75 비율과도 맞춤)
ID: treal_NNNN (RAISE 원본 ID 순 → COCO ID 순), tai_NNNN (ai_train 번호 순).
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

DATA = Path(__file__).resolve().parent
TRAIN = DATA / "train"
AI_DIR = DATA.parents[1] / "holdout_kit" / "ais2_train_ai"
MANIFEST = TRAIN / "manifest.csv"
CATEGORIES = TRAIN / "categories.csv"
GEN_NAME = {"sdxl": "sdxl", "sdxl_lightning": "sdxl-lightning", "flux_schnell": "flux1-schnell"}


def read_csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def plan_real(collected_by: str) -> list[dict]:
    raise_rows = sorted(read_csv(TRAIN / "raise_train" / "sources.csv"), key=lambda r: r["original_id"])
    coco_rows = sorted(read_csv(TRAIN / "coco_train" / "sources.csv"), key=lambda r: int(r["coco_id"]))
    srcs = [("raise", TRAIN / "raise_train" / "png" / r["file"], r["category"], REAL_SOURCE_URL, REAL_LICENSE, r)
            for r in raise_rows]
    srcs += [("coco", TRAIN / "coco_train" / "jpg" / r["file"], "coco", r["flickr_url"], f"COCO; {r['license']}", r)
             for r in coco_rows]
    jobs = []
    for i, (kind, src, cat, url, lic, r) in enumerate(srcs, start=1):
        if not src.exists():
            sys.exit(f"{src} 없음 (sources.csv에는 있음)")
        ext, quality = REAL_FORMATS[(i - 1) % len(REAL_FORMATS)]
        sid = f"treal_{i:04d}"
        jobs.append({"kind": kind, "src": src, "quality": quality, "category": cat, "coco_id": r.get("coco_id"),
                     "row": {"image_id": f"{sid}_original", "source_id": sid, "label": "real", "version": "original",
                             "file_path": f"train/images/real/{sid}_original.{ext}", "generator": "camera",
                             "source_url": url, "license": lic, "collected_by": collected_by}})
    print(f"실제 사진: {len(jobs)}장 (RAISE {len(raise_rows)}, COCO {len(coco_rows)})")
    return jobs


def convert_coco(job: dict, dest: Path) -> str:
    with Image.open(job["src"]) as im:
        im = im.convert("RGB")
        if job["quality"] is None:
            im.save(dest, "PNG")
            fmt = "PNG"
        else:
            im.save(dest, "JPEG", quality=job["quality"], subsampling=2)
            fmt = f"JPEG q{job['quality']} 4:2:0"
        return f"COCO test2017 id {job['coco_id']}; {im.width}x{im.height} 크기 그대로; {fmt}"


def plan_ai(collected_by: str) -> list[dict]:
    log = {}
    for line in (AI_DIR / "log.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line)
            log[r["image_id"]] = r  # 재생성으로 중복된 줄은 마지막 것
    jobs = []
    for i, (train_id, r) in enumerate(sorted(log.items()), start=1):
        src = AI_DIR / r["file"]
        if not src.exists():
            sys.exit(f"{src} 없음 (log.jsonl에는 있음)")
        gen = GEN_NAME[r["generator"]]
        ext = ".jpg" if gen == "sdxl-lightning" else src.suffix.lower()
        sid = f"tai_{i:04d}"
        seed = r["seed"] if r.get("seed") is not None else "없음"
        jobs.append({"kind": "ai", "src": src, "gen": gen, "category": r["category"],
                     "row": {"image_id": f"{sid}_original", "source_id": sid, "label": "ai", "version": "original",
                             "file_path": f"train/images/ai/{sid}_original{ext}", "generator": gen, "source_url": "",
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
        sys.exit(f"{MANIFEST.relative_to(DATA)}가 이미 있습니다. 다시 만들려면 train/manifest.csv, categories.csv, "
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
            sys.exit(f"{dest.relative_to(DATA)}가 이미 있습니다. train/images/를 지우고 다시 실행하세요.")
        dest.parent.mkdir(parents=True, exist_ok=True)
        if j["kind"] == "raise":
            j["row"]["notes"] = convert_real(j, dest)
        elif j["kind"] == "coco":
            j["row"]["notes"] = convert_coco(j, dest)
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
