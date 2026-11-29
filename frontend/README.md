# frontend — AI Image Detector (웹)

React + Vite(JavaScript) 웹 프론트엔드. 현재는 기본 화면(이미지 선택·미리보기)만 있고, 추론 서버(`inference/`) 연동은 아직 없다.

## 실행

```bash
cd frontend
npm install        # 최초 1회
npm run dev        # http://localhost:5173
npm run build      # dist/ 생성
npm run lint       # oxlint
```

## 현재 구현 범위

- 이미지 파일 선택(버튼·드래그 앤 드롭), 이미지 형식·10MB 제한 검사
- 브라우저 미리보기 (`URL.createObjectURL`, 메모리에서만 다루며 교체 시 해제)
- 분석 버튼은 "준비 중" 안내만 표시
