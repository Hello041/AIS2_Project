# TraceLens — AI 생성 이미지 판별 서비스 (18조)

이미지 한 장을 올리면 AI 생성 이미지 탐지 모델 3종이 분석하고, 결과를 **'AI 생성 흔적 약함 / 판단하기 어려움 / 강함'** 세 구간으로 보여 주는 서비스다.
AI 생성 여부를 단정하지 않는 **참고용** 서비스이며, 애매하면 항상 '판단하기 어려움' 쪽으로 판정한다(실제 사진을 AI로 잘못 판정하는 것을 가장 피한다).

- 클라이언트: Android 앱(Expo), 웹(React + Vite)
- 서버: FastAPI 추론 서버 (모델 3종 + 출처 확인 + 모델 주목 영역)
- 담당: 김정효(모델·추론 서버), 임정민(앱·웹)

## 주요 기능

| 기능 | 설명 |
|---|---|
| 종합 판정 | 모델 3종의 구간을 규칙으로 합쳐 한 가지 결과로 보여 준다 |
| 모델별 결과 | 모델마다 약함·어려움·강함 3칸 막대. **숫자 점수는 표시하지 않는다** (점수는 확률이 아니므로) |
| 모델 주목 영역 | B-Free가 이미지의 어느 부분을 주로 봤는지 색으로 겹쳐 보여 준다 (Attention Rollout). AI 생성의 증거가 아니라 참고용 시각화 |
| 출처 확인 (C2PA) | 이미지에 C2PA 출처 기록(콘텐츠 서명)이 있으면 검증해 `유효 / 검증 실패 / 기록 없음`을 표시한다 |
| 내 기록 (앱) | 분석 결과를 휴대폰 안에만 저장한다. 이미지는 저장하지 않는다 |

## 구조

```
휴대폰 앱 (Expo, APK) ─┐
                       ├─ HTTPS ─ ngrok 터널 ─ FastAPI 추론 서버 (로컬 PC, GPU/CPU)
웹 (React + Vite)    ──┘                          ├─ Community Forensics
                                                  ├─ AIDE (전이학습 분류층)
                                                  ├─ B-Free (+ 주목 영역)
                                                  └─ C2PA·EXIF 출처 확인
```

```
app/          Expo(React Native) Android 앱
frontend/     React + Vite 웹
inference/    FastAPI 추론 서버
  main.py           GET /health, POST /analyze
  detectors/        모델별 모듈 (commfor.py, aide.py, bfree.py). 모델 교체는 이 폴더 안에서 끝난다
  banding.py        원점수 → 구간, 종합 판정 (판정 로직은 여기에만)
  thresholds.yaml   모델별 경계값
  heatmap.py        모델 주목 영역 그림
  provenance.py     C2PA 서명 검증, EXIF 요약 (GPS 제외)
  tests/            단위 테스트 (pytest)
ml/           채점·평가 스크립트, 데이터 구성 스크립트, 평가 보고서
docs/         구현 계획서(설계·측정값·결정 사항의 기준 문서), 기획서, 발표 자료
```

## 탐지 모델

| 모델 | 출처 | 특징 | 라이선스 |
|---|---|---|---|
| Community Forensics (`commfor`) | Park & Owens, CVPR 2025 | 생성기 수천 종으로 학습한 ViT-S/16 | MIT |
| AIDE (`aide`) | Yan et al., ICLR 2025 | 주파수(DCT) 패치 + ConvNeXt-XXL 의미 특징. **우리 데이터로 분류층을 전이학습** | 코드 MIT, 가중치 명시 없음 |
| B-Free (`bfree`) | Guillaro et al., CVPR 2025 | 편향을 줄인 학습 방식의 DINOv2 ViT-B/14 | **비영리 전용** (GRIP-UNINA) |

각 모델은 `0~1` 원점수(클수록 AI 쪽, 확률 아님)를 내고, `thresholds.yaml`의 경계값으로 구간을 정한다.

```
score < low          → weak       (AI 생성 흔적 약함)
low ≤ score ≤ high   → uncertain  (판단하기 어려움)
score > high         → strong     (AI 생성 흔적 강함)
```

**종합 판정 규칙** (`banding.overall()`)
1. `strong`과 `weak`가 함께 나오면 → `uncertain`
2. 아니면 과반수(3개 중 2개 이상)가 나온 구간
3. 과반수가 없으면 → `uncertain`

경계값은 실제 사진 중 `strong`으로 잘못 판정되는 비율(위양성률, FPR)이 모델별 약 5%가 되도록 정했다(검증용 800장 기준).

## AIDE 전이학습

**배경.** 처음 쓴 AIDE는 첫 번째 확인용 데이터(2,000장)에서 AUC 0.757로 세 모델 중 가장 약했다. AI 이미지의 11.8%만 `strong`으로 판정해, 다른 두 모델이 `strong`을 내도 AIDE의 `weak`가 종합 판정을 `uncertain`으로 끌어내리는 경우가 많았다.

**방법.** 모델 전체가 아니라 **마지막 분류층만** 다시 학습했다.
- AIDE 구조: DCT 패치 → ResNet-50 두 개(2048차원) + 원본 → ConvNeXt-XXL(256차원) → 분류층 MLP(2304 → 1024 → 2)
- 백본(약 9억 파라미터)은 고정하고, 분류층(약 240만 파라미터)만 원래 가중치에서 시작해 학습
- 이 방식을 고른 이유
  - 사전 조사에서 고정된 특징만으로도 실제/AI가 거의 완벽히 구분됐다(로지스틱 회귀 AUC 0.999). 문제는 특징이 아니라 분류층이었다
  - 학습 데이터가 원본 600장으로 적어, 모델 전체를 학습하면 과적합 위험이 크다
  - GPU 없이 CPU로 학습해야 했다
- 설정: AdamW(lr 1e-4, weight decay 1e-2), 배치 64, epoch 46 (학습 데이터 안의 5-fold 교차검증으로 결정)
- 결과 파일: `inference/weights/aide/aide_fc_transfer.pt` (9MB, 저장소에 포함)

**데이터.** 모든 묶음은 서로 이미지가 겹치지 않는다(RAISE 사진 ID, AI 이미지 시드·프롬프트로 확인).

| 용도 | 구성 | 실제 사진 출처 | AI 생성기 |
|---|---|---|---|
| 학습 | 원본 600장 × 4종(원본·JPEG 70·50% 축소·스크린샷) = 2,400장 | RAISE, COCO | SDXL, SDXL-Lightning, FLUX.1-schnell |
| 검증 | 800장 (원본 200 × 4종) — 경계값도 이 데이터로 정함 | RAISE | 같은 3종 |
| 과적합 확인 | 2,000장 (원본 500 × 4종) | RAISE | 같은 3종 |
| **최종 평가** | **원본 500장** (학습·경계값 결정에 한 번도 쓰지 않음) | RAISE 125 + **Open Images 125** (학습에 없는 출처) | 같은 3종 |

**AIDE 단독 AUC**

| 데이터 | 전이학습 전 | 전이학습 후 |
|---|---|---|
| 검증 800장 | 0.775 | **0.997** |
| 과적합 확인 2,000장 | 0.757 | **0.995** |
| 최종 평가 500장 | — | 0.990 |

변형별(2,000장)로도 JPEG 0.996, 축소 0.994, 스크린샷 0.995로 고르게 올랐다(전에는 축소 0.649, 스크린샷 0.693).
학습 데이터와 처음 보는 데이터의 성능 차이가 거의 없어 과적합 흔적은 보이지 않는다.

**경계값.** 같은 규칙으로 다시 정하니 `low = high = 0.1134`가 되어 AIDE 단독으로는 '어려움' 구간이 없다. 구간을 일부러 만들어 봤지만 3모델 종합 결과는 거의 같고 FPR이 오히려 나빠져(0% → 0.25%) 그대로 두었다.

## 최종 평가 결과 (3모델 종합, 처음 보는 원본 500장)

| 구분 | n | 약함 | 어려움 | 강함 |
|---|---|---|---|---|
| 실제 사진 전체 | 250 | 83.2% | 16.0% | **0.8%** (95% 신뢰구간 0.1~2.9%) |
| 실제 · RAISE | 125 | 87.2% | 12.8% | 0.0% |
| 실제 · Open Images | 125 | 79.2% | 19.2% | 1.6% |
| AI 이미지 전체 | 250 | 0.4% | 6.4% | **93.2%** (95% 신뢰구간 89.3~96.0%) |
| AI · FLUX.1-schnell | 81 | 1.2% | 16.0% | 82.7% |
| AI · SDXL | 85 | 0.0% | 3.5% | 96.5% |
| AI · SDXL-Lightning | 84 | 0.0% | 0.0% | 100.0% |

- **목표(FPR ≤ 5%) 충족.** 실제 사진을 `strong`으로 판정한 2장 중 1장은 카메라 사진이 아닌 3D 렌더링 이미지, 1장은 어두운 일식 사진이었다.
- 전이학습 전 첫 번째 확인용 2,000장에서는 FPR 0.0%, AI→`strong` 68.4%였다(데이터가 달라 직접 비교는 참고용).
- 모델 단독 FPR: commfor 6.0%, AIDE 10.0%, B-Free 4.4%. 종합 규칙이 모델 하나의 오판을 걸러 준다.

**한계**
- AIDE 단독 FPR이 RAISE 4.0%, Open Images 16.0%로, 학습에 없던 출처의 실제 사진에서 높아진다. 종합 규칙 덕분에 최종 판정에는 영향이 작지만, AIDE를 단독으로 쓰면 안 된다.
- 평가에 쓴 AI 생성기는 학습과 같은 3종이라, 처음 보는 생성기(Midjourney, GPT 이미지 등)에서의 성능은 알 수 없다.
- 최종 평가는 시간 제약으로 원본만 채점했다(변형은 800장·2,000장에서 확인).

자세한 측정값과 결정 과정은 [`docs/18조_MVP_완성본_구현계획서.md`](docs/18조_MVP_완성본_구현계획서.md) §7에 있다.

## 문제 해결 사례: iPhone HDR 사진 분석 실패

**증상.** iPhone으로 찍은 사진만 웹에서 "지원하지 않는 이미지입니다"(HTTP 400)로 실패했다. 크기·해상도 제한은 모두 통과한 JPEG였다.

**원인.** iPhone HDR 사진은 JPEG 파일 안에 이미지가 2장 들어 있다.

```
┌─ 첫 번째 JPEG (원본 사진) ───────────────┐
│ FFD8            시작 표시                 │
│ APP1 (EXIF)     촬영 정보                 │
│ APP2 (MPF)      목차: 이미지 2장, 위치     │  ← 지움
│ 사진 압축 데이터                          │
│ FFD9            끝 표시                   │
└──────────────────────────────────────────┘
┌─ 두 번째 JPEG (HDR 게인맵) ──────────────┐
│ FFD8 … 압축 데이터 … FFD9                │  ← 잘라 냄
└──────────────────────────────────────────┘
```

- 일반 JPEG는 HDR 밝기 범위를 담지 못한다. 그래서 iPhone은 일반 밝기 사진 뒤에 **게인맵**(부분마다 얼마나 더 밝게 보여 줄지를 담은 작은 흑백 이미지)을 붙인다. HDR 화면은 이를 적용해 더 밝게 보여 주고, 일반 화면은 무시한다.
- 두 이미지를 묶는 목차가 APP2의 **MPF**(Multi-Picture Format)다. 서버의 Pillow는 MPF를 보고 이 파일을 JPEG가 아닌 **MPO**로 인식했고, MPO는 서버 허용 형식(JPEG·PNG·WebP)이 아니라 400을 냈다.

**해결.** 웹에서 업로드하기 전에 처리한다(`frontend/src/prepare.js`). 서버는 고치지 않았다.
1. JPEG 머리를 읽어 Pillow가 MPO로 볼 파일인지 Pillow와 같은 규칙으로 판정한다. MPF가 없거나, 이미지가 1장이거나, Android Ultra HDR 표시가 있으면 원본 그대로 보낸다.
2. 변환이 필요하면 **다시 압축하지 않고** MPF 구간을 지우고, 첫 번째 끝 표시(`FFD9`) 뒤의 게인맵을 잘라 낸다.
3. 결과가 정상 JPEG인지, 해상도가 같은지, MPF가 남지 않았는지 다시 검사한다. 실패하면 원본을 보내지 않고 안내한다.

**결과.**
- 실패했던 iPhone 사진(5712×4284): 4.16MB → 3.61MB(줄어든 만큼이 게인맵), 해상도 그대로, 서버 검사 통과
- 직접 만든 MPO로 검증: 서버가 읽던 첫 장과 변환본의 **픽셀 차이 0** → 분석 결과가 바뀌지 않는다
- Android 앱은 같은 경우를 기기에서 JPEG로 변환하도록 이미 구현되어 있다

## API

`POST /analyze` — `multipart/form-data`, 필드 `image` (JPEG·PNG·WebP, 10MB 이하)

```json
{
  "overall": "strong",
  "overall_method": "rule",
  "models": [
    {"name": "commfor", "raw_score": 0.91, "band": "strong"},
    {"name": "aide", "raw_score": 0.97, "band": "strong"},
    {"name": "bfree", "raw_score": 0.88, "band": "strong"}
  ],
  "heatmap": {"model": "bfree", "png_base64": "...", "coverage": 1.0},
  "provenance": {"c2pa": "none", "summary": null, "exif": {"camera": null, "software": null}},
  "elapsed_ms": 12500,
  "disclaimer": "..."
}
```

- 오류: 400(형식·디코딩 실패), 413(10MB 초과), 500(추론 오류)
- `GET /health` → `{"status": "ok", "models": ["commfor", "aide", "bfree"]}`
- 앱·웹은 `raw_score`와 `overall_method`를 화면에 표시하지 않는다

## 개인정보

- 업로드 이미지는 서버 메모리(`BytesIO`)에서만 다루고 디스크·임시 파일·로그에 남기지 않는다
- 로그에는 크기·처리 시간·상태 코드만 남긴다 (파일명 없음)
- EXIF는 방향·카메라·소프트웨어 태그만 읽고, GPS는 읽지 않는다
- C2PA 검증 시 이미지 안의 외부 URL(원격 매니페스트·OCSP)에 접속하지 않는다

## 실행

**추론 서버** (Python 3.10)
```bash
python -m venv .venv && .venv\Scripts\activate
pip install -r inference/requirements.txt
python inference/scripts/download_weights.py          # 가중치 약 3.8GB (AIDE 전이학습 분류층은 저장소에 포함)
cd inference
uvicorn main:app --host 0.0.0.0 --port 8000
DEVICE=cuda DEVICE_AIDE=cpu uvicorn main:app --host 0.0.0.0 --port 8000   # GPU (VRAM 부족 시 AIDE만 CPU)
pytest -q                                              # 테스트
```
외부에서 접속할 때는 ngrok으로 8000 포트를 연다. 자세한 내용은 [`inference/README.md`](inference/README.md).

**웹**
```bash
cd frontend
npm install
echo VITE_API_BASE_URL=http://localhost:8000 > .env.local
npm run dev
```
자세한 내용은 [`frontend/README.md`](frontend/README.md).

**앱**
```bash
cd app
npm install
echo API_BASE_URL=http://<노트북 IP>:8000 > .env
npx expo start            # 실제 휴대폰 Expo Go로 QR 스캔
```
APK는 EAS Build로 만든다. 자세한 내용은 [`app/README.md`](app/README.md).

## 라이선스와 인용

- **B-Free는 비영리 라이선스**(GRIP-UNINA)라 상업적으로 사용할 수 없다.
- 모델: Park & Owens, *Community Forensics*, CVPR 2025 / Yan et al., *A Sanity Check for AI-generated Image Detection* (AIDE), ICLR 2025 / Guillaro et al., *A Bias-Free Training Paradigm for More General AI-generated Image Detection* (B-Free), CVPR 2025
- 데이터: RAISE (Dang-Nguyen et al., ACM MMSys 2015, 비상업 연구용), COCO (Lin et al., 2014), Open Images V4 (CC BY 2.0). 이미지와 점수 파일은 저장소에 올리지 않는다.
- C2PA: [c2pa-python](https://github.com/contentauth/c2pa-python) (MIT OR Apache-2.0)
