"""새 확인용(holdout2) 실제 사진: Open Images V4 validation에서 골라 받는다 (2026-11-29).

    python ml/data/openimages_download.py --n 125 --seed 2028 --out ml/data/holdout2/openimages

- 목록: validation-images-with-rotation.csv (Open Images 공식, 약 15MB). 이미지는 공개 S3(긴 변 1024px)에서 한 장씩.
- 학습 데이터(RAISE·COCO)에 없는 출처라서, 처음 보는 실제 사진에서의 FPR을 확인하는 데 쓴다.
- CC BY 2.0만, 회전 정보가 있는 사진은 뺀다 (S3 이미지에 회전이 반영돼 있지 않아서).
- 받은 목록: <out>/sources.csv (file, image_id, width, height, license, author, landing_url)
"""
import argparse
import csv
import io
import random
import urllib.request
from pathlib import Path

from PIL import Image

LIST_URL = "https://storage.googleapis.com/openimages/2018_04/validation/validation-images-with-rotation.csv"
IMG_URL = "https://s3.amazonaws.com/open-images-dataset/validation/{}.jpg"
CC_BY = "https://creativecommons.org/licenses/by/2.0/"


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--n", type=int, default=125)
    p.add_argument("--seed", type=int, default=2028)
    p.add_argument("--out", default="ml/data/holdout2/openimages")
    args = p.parse_args()
    out = Path(args.out)
    (out / "jpg").mkdir(parents=True, exist_ok=True)

    lst = out / "validation-images-with-rotation.csv"
    if not lst.exists():
        lst.write_bytes(fetch(LIST_URL))
    with lst.open(encoding="utf-8", newline="") as f:
        cands = [r for r in csv.DictReader(f) if r["License"] == CC_BY and r["Rotation"] in ("", "0", "0.0")]
    cands.sort(key=lambda r: r["ImageID"])
    rng = random.Random(args.seed)
    rng.shuffle(cands)
    print(f"후보 {len(cands)}장 (CC BY 2.0, 회전 없음)")

    rows = []
    for r in cands:
        if len(rows) == args.n:
            break
        dest = out / "jpg" / f"{r['ImageID']}.jpg"
        try:
            if not dest.exists():
                data = fetch(IMG_URL.format(r["ImageID"]))
                with Image.open(io.BytesIO(data)) as im:
                    im.verify()
                dest.write_bytes(data)
            with Image.open(dest) as im:
                w, h = im.size
        except Exception as e:  # 지워진 이미지·깨진 파일은 건너뛰고 다음 후보
            print(f"  건너뜀 {r['ImageID']}: {type(e).__name__}")
            continue
        rows.append({"file": dest.name, "image_id": r["ImageID"], "width": w, "height": h,
                     "license": "CC BY 2.0", "author": r["Author"], "landing_url": r["OriginalLandingURL"]})
        if len(rows) % 25 == 0:
            print(f"  {len(rows)}/{args.n}", flush=True)
    with (out / "sources.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"완료: {len(rows)}장 → {out / 'jpg'}")


if __name__ == "__main__":
    main()
