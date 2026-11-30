// 추론 서버(inference/main.py) 호출. 계획서 §5.4 API 기준.
//
// 서버 주소는 VITE_API_BASE_URL (frontend/.env.local, Git 제외). 없으면 로컬 개발 서버.
// ngrok 무료 주소는 이 헤더가 없으면 브라우저 요청에 경고 HTML을 돌려주므로 모든 요청에 붙인다
// (CORS 사전 요청은 서버가 Access-Control-Allow-Headers로 허용 — 2026-11-29 Chrome·Edge 확인).

const DEFAULT_API_BASE_URL = 'http://localhost:8000'
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL).replace(/\/+$/, '')

const NGROK_HEADER = { 'ngrok-skip-browser-warning': 'true' }
export const TIMEOUT_MS = 120_000 // 앱과 같은 120초

export const MAX_SIZE_BYTES = 10 * 1024 * 1024 // 서버 413 기준과 동일
export const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'] // 서버 ALLOWED_FORMATS = JPEG, PNG, WEBP
const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp']
const BANDS = ['weak', 'uncertain', 'strong']

/** 사용자에게 보여 줄 메시지를 가진 오류. kind로 원인을 구분한다. */
export class ApiError extends Error {
  constructor(kind, message) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
  }
}

/** 파일 형식 검사. 브라우저가 type을 비워 두는 경우(일부 환경)는 확장자로 판단한다. 최종 판단은 서버가 한다. */
export function isAllowedImage(file) {
  if (file.type) return ALLOWED_TYPES.includes(file.type)
  const ext = file.name.split('.').pop()?.toLowerCase()
  return ALLOWED_EXTENSIONS.includes(ext)
}

const STATUS_MESSAGE = {
  400: '지원하지 않는 이미지입니다. JPEG·PNG·WebP 형식이며, 너무 작거나(가로·세로 32px 미만) 너무 크지(2,500만 화소 초과) 않은 이미지를 선택해 주세요.',
  413: '10MB 이하 이미지를 선택해 주세요.',
  500: '서버에서 분석에 실패했습니다. 잠시 후 다시 시도해 주세요.',
}

/** 응답이 계획서 §5.4 형식인지 확인하고, 화면에 필요한 값만 남긴다 (raw_score·overall_method는 버린다). */
function toResult(data) {
  if (!data || typeof data !== 'object' || !BANDS.includes(data.overall) || !Array.isArray(data.models)) {
    throw new ApiError('format', '서버 응답 형식이 예상과 다릅니다.')
  }
  const models = data.models
    .filter((m) => m && typeof m.name === 'string' && BANDS.includes(m.band))
    .map((m) => ({ name: m.name, band: m.band }))
  if (models.length === 0) throw new ApiError('format', '서버 응답에 모델 결과가 없습니다.')

  const h = data.heatmap
  const heatmap =
    h && typeof h.png_base64 === 'string' && h.png_base64.length > 0
      ? {
          model: typeof h.model === 'string' ? h.model : '',
          src: `data:image/png;base64,${h.png_base64}`,
          coverage: Number.isFinite(h.coverage) ? Math.min(Math.max(h.coverage, 0), 1) : null,
        }
      : null

  return {
    overall: data.overall,
    models,
    heatmap,
    provenance: data.provenance && typeof data.provenance === 'object' ? data.provenance : null,
    elapsedMs: Number.isFinite(data.elapsed_ms) ? data.elapsed_ms : null,
    disclaimer: typeof data.disclaimer === 'string' ? data.disclaimer : '',
  }
}

/** POST /analyze (multipart, 필드 image). 성공하면 화면용 결과, 실패하면 ApiError. */
export async function analyzeImage(file, { signal } = {}) {
  const form = new FormData()
  form.append('image', file) // Content-Type은 브라우저가 boundary와 함께 정한다

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, TIMEOUT_MS)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)

  let res
  try {
    res = await fetch(`${API_BASE_URL}/analyze`, {
      method: 'POST',
      body: form,
      headers: NGROK_HEADER,
      signal: controller.signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (timedOut) throw new ApiError('timeout', '분석 시간이 120초를 넘어 중단했습니다. 서버가 바쁘거나 이미지가 클 수 있습니다.')
      throw new ApiError('aborted', '분석을 취소했습니다.')
    }
    throw new ApiError(
      'network',
      '서버에 연결할 수 없습니다. 추론 서버와 터널(ngrok)이 실행 중인지, 서버 주소가 맞는지 확인해 주세요.',
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }

  const contentType = res.headers.get('content-type') || ''
  if (contentType.includes('text/html')) {
    // ngrok 경고·오프라인 안내 페이지 등 — 서버(JSON)가 아닌 곳에서 온 응답
    throw new ApiError('html', '서버 대신 터널 안내 페이지가 응답했습니다. 추론 서버가 꺼져 있거나 터널 주소가 바뀌었을 수 있습니다.')
  }

  if (!res.ok) {
    const message = STATUS_MESSAGE[res.status] ?? `서버 오류가 발생했습니다 (HTTP ${res.status}).`
    throw new ApiError(`http_${res.status}`, message)
  }

  let data
  try {
    data = await res.json()
  } catch {
    throw new ApiError('format', '서버 응답을 읽을 수 없습니다.')
  }
  return toResult(data)
}
