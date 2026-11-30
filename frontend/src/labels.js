// 화면 문구. 앱(app/src/lib/labels.ts)의 팀 용어와 맞춘다.
// 'weak'은 "AI 생성 흔적이 약하다"는 뜻이지 "실제 사진"이라는 판정이 아니다 — 확정 표현을 쓰지 않는다.

export const OVERALL_LABEL = {
  weak: 'AI 생성 흔적 약함',
  uncertain: '판단하기 어려움',
  strong: 'AI 생성 흔적 강함',
}

export const OVERALL_DESCRIPTION = {
  weak: 'AI 생성 흔적이 약하게 나타났습니다.',
  uncertain: 'AI 생성 여부를 판단하기 어려운 결과입니다.',
  strong: 'AI 생성 흔적이 강하게 나타났습니다.',
}

export const UNCERTAIN_NOTE = '분석이 실패한 것이 아니라, 모델들의 결과만으로는 어느 한쪽이라고 보기 어려운 경우입니다.'

export const SEGMENT_LABEL = { weak: '약함', uncertain: '어려움', strong: '강함' }
export const BAND_ORDER = ['weak', 'uncertain', 'strong']

export const MODELS_NOTICE = '모델별 결과는 AI 생성 흔적에 대한 추정 구간이며 확률이 아닙니다. 모델마다 분석 방식이 달라 결과가 서로 다를 수 있습니다.'

const MODEL_NAMES = { commfor: 'CommFor', aide: 'AIDE', bfree: 'B-Free', univfd: 'UnivFD' }
export function modelDisplayName(name) {
  return Object.prototype.hasOwnProperty.call(MODEL_NAMES, name) ? MODEL_NAMES[name] : name
}

export const HEATMAP_NOTICE = '색상은 이미지 안에서 모델이 상대적으로 더 주목한 정도(파랑 → 노랑 → 빨강)이며, AI 생성이나 조작의 증거가 아닙니다. 색은 이미지마다 따로 맞추므로 다른 이미지와 비교할 수 없습니다.'
export function heatmapCoverageNote(modelName, coverage) {
  if (coverage == null) return `${modelName}가 분석한 영역에 주목 정도를 색으로 겹쳐 표시했습니다.`
  const pct = Math.max(1, Math.round(coverage * 100))
  return coverage < 0.95 // 앱과 같은 기준
    ? `${modelName}는 이 이미지의 약 ${pct}%만 분석했습니다. 회색 빗금은 모델이 보지 않은 영역이며 AI 생성 여부와 관계없습니다.`
    : `${modelName}가 분석한 영역에 주목 정도를 색으로 겹쳐 표시했습니다.`
}

export const DISCLAIMER = '이 결과는 AI 생성 흔적을 분석한 참고 정보이며, 이미지의 실제 생성 여부를 확정하지 않습니다.'

// 출처 확인 (C2PA). 앱(app/src/lib/resultView.ts provenanceView)과 같은 문구. EXIF·위치 정보는 표시하지 않는다.
const C2PA_TEXT = {
  valid: { title: 'C2PA 출처 기록이 확인되었습니다.' },
  invalid: { title: 'C2PA 출처 기록이 있으나 검증에 실패했습니다.', detail: '기록이 손상되었거나 변경되었을 수 있습니다.' },
  none: {
    title: 'C2PA 출처 기록이 확인되지 않았습니다.',
    detail: '기록이 없다는 사실만으로 AI 생성 이미지라고 판단할 수 없습니다.',
  },
}
export function provenanceView(p) {
  if (p == null) return { title: '준비 중', detail: 'C2PA 출처 확인은 아직 제공하지 않습니다.' }
  const c2pa = typeof p === 'object' ? p.c2pa : undefined
  return Object.prototype.hasOwnProperty.call(C2PA_TEXT, c2pa) ? C2PA_TEXT[c2pa] : { title: '출처 정보를 표시할 수 없습니다.' }
}
