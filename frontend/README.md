# frontend — TraceLens 웹

React + Vite(JavaScript)로 만든 TraceLens 웹 화면. 이미지를 올리면 FastAPI 추론 서버(`inference/`)의 `POST /analyze`를 호출해
CommFor·AIDE·B-Free 세 모델의 결과와 B-Free 모델 주목 영역(히트맵)을 보여 준다. 결과는 참고 정보이며 AI 생성 여부를 확정하지 않는다.

## 실행

분석하려면 **추론 서버가 실행 중이어야 한다** (실행 방법은 `inference/README.md`). 외부 주소로 접속할 때는 ngrok 터널도 켜 둔다.
서버가 꺼져 있으면 화면은 열리지만 분석 시 "서버에 연결할 수 없습니다" 안내가 나온다.

```bash
cd frontend
npm install        # 최초 1회
npm run dev        # 개발 서버 http://localhost:5173
npm run build      # 배포용 빌드 → dist/
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173)
npm run lint       # oxlint 코드 검사
```

## 서버 주소 설정

`.env.example`을 `.env.local`로 복사해 `VITE_API_BASE_URL`에 추론 서버 주소를 넣는다. 값이 없으면 `http://localhost:8000`을 쓴다.

```bash
# 같은 PC의 서버
VITE_API_BASE_URL=http://localhost:8000
# ngrok 터널을 쓸 때는 그 HTTPS 주소로 바꾼다
```

- `.env.local`은 Git에 올라가지 않는다(`*.local`). 실제 ngrok 주소는 이 파일에만 넣는다.
- 주소는 빌드할 때 코드에 들어가므로, 바꾼 뒤에는 `npm run dev`를 다시 실행하거나 다시 빌드한다.
- 모든 요청에 `ngrok-skip-browser-warning: true` 헤더가 자동으로 붙는다(`src/api.js`). 이 헤더가 없으면 ngrok 무료 주소가
  브라우저 요청에 경고 HTML을 돌려줘 분석이 실패한다. 서버 CORS 설정은 이 헤더를 허용한다(2026-11-29 Chrome·Edge 확인).

## 주요 기능

- 이미지 선택(버튼·드래그 앤 드롭), JPEG·PNG·WebP만 허용, 10MB 초과 거부 (서버 기준과 동일)
- 브라우저 미리보기 (`URL.createObjectURL`, 메모리에서만 다루며 교체 시 해제)
- `POST /analyze` 호출: `FormData`의 `image` 필드, 제한 시간 120초, 분석 중 로딩 표시와 중복 요청 방지
- 결과 화면
  - 종합 판정: AI 생성 흔적 강함 / 약함 / 판단하기 어려움 (문구는 앱 `app/src/lib/labels.ts`와 동일)
  - 모델별 결과: CommFor·AIDE·B-Free 각각 약함·어려움·강함 3칸 막대 (숫자 점수 없음)
  - B-Free 모델 주목 영역(히트맵)과 분석 범위 안내 — 참고용 시각화이며 AI 생성의 증거가 아니다
  - 처리 시간
- `raw_score`(원점수)와 `overall_method`는 화면에 표시하지 않는다 (CLAUDE.md API 규칙)
- 오류 안내: 서버 연결 실패, 터널 안내 페이지(HTML) 응답, 400(지원하지 않는 이미지)·413(10MB 초과)·500(분석 실패),
  시간 초과, 예상과 다른 응답 형식. 오류가 나도 선택한 이미지는 그대로 남는다
- Android 앱(APK) 다운로드 링크, 개인정보·참고용 안내

## 파일 구성

| 파일 | 역할 |
|---|---|
| `src/App.jsx` | 화면 전체: 업로드, 분석 요청 상태, APK 링크, 안내 문구 |
| `src/api.js` | 서버 주소, `/analyze` 요청, 제한 시간, 오류 구분, 응답 검사 |
| `src/ResultView.jsx` | 분석 결과 표시 |
| `src/labels.js` | 화면 문구 (앱과 같은 팀 용어) |
| `.env.example` | 서버 주소 설정 예시 (`.env.local`로 복사해 사용) |

## 개인정보

- 이 웹 화면은 이미지·분석 결과를 저장하지 않는다 (브라우저 저장소·서버 기록 없음).
- 서버는 업로드를 메모리에서만 처리하고 디스크에 저장하지 않는다 (`inference/main.py`).
