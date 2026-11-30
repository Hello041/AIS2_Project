"""AIDE 전이학습용 실제 사진: COCO test2017에서 150장을 골라 받는다 (2026-11-29).

    python ml/data/coco_download.py --n 150 --seed 2027 --out ml/data/train/coco_train

- 이미지 정보(라이선스·URL)는 image_info_test2017.zip(약 1MB)에서 읽는다. 이미지는 한 장씩 받는다.
- 변형(재압축·축소)을 만들므로 2차 저작물을 금지하는 ND 라이선스(id 3, 6)는 뺀다.
- COCO 사진은 긴 변 640px 안팎이다. build_train.py가 확대하지 않고 그대로 쓴다.
- 받은 목록: <out>/sources.csv (file, coco_id, width, height, license, flickr_url)
"""
import argparse
import csv
import io
import json
import random
import urllib.request
import zipfile
from pathlib import Path

INFO_URL = "http://images.cocodataset.org/annotations/image_info_test2017.zip"
ND_LICENSES = {3, 6}  # Attribution-NonCommercial-NoDerivs, Attribution-NoDerivs


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--n", type=int, default=150)
    p.add_argument("--seed", type=int, default=2027)
    p.add_argument("--out", default="ml/data/train/coco_train")
    args = p.parse_args()
    out = Path(args.out)
    (out / "jpg").mkdir(parents=True, exist_ok=True)

    info_zip = out / "image_info_test2017.zip"
    if not info_zip.exists():
        info_zip.write_bytes(fetch(INFO_URL))
    with zipfile.ZipFile(info_zip) as z:
        info = json.loads(z.read(next(n for n in z.namelist() if n.endswith("image_info_test2017.json"))))
    licenses = {l["id"]: l["name"] for l in info["licenses"]}
    cands = sorted((im for im in info["images"] if im["license"] not in ND_LICENSES), key=lambda im: im["id"])
    picks = random.Random(args.seed).sample(cands, args.n)
    print(f"후보 {len(cands)}장 (ND 제외) 중 {len(picks)}장")

    rows = []
    for k, im in enumerate(picks, 1):
        dest = out / "jpg" / im["file_name"]
        if not dest.exists():
            dest.write_bytes(fetch(im["coco_url"]))
        rows.append({"file": im["file_name"], "coco_id": im["id"], "width": im["width"], "height": im["height"],
                     "license": licenses[im["license"]], "flickr_url": im.get("flickr_url", "")})
        if k % 25 == 0:
            print(f"  {k}/{len(picks)}", flush=True)
    with (out / "sources.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"완료: {len(rows)}장 → {out / 'jpg'}")


if __name__ == "__main__":
    main()
