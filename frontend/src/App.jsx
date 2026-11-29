import { useEffect, useRef, useState } from 'react'
import './App.css'
import { ALLOWED_TYPES, ApiError, MAX_SIZE_BYTES, analyzeImage, isAllowedImage } from './api.js'
import ResultView from './ResultView.jsx'
import { PrepareError, prepareUpload } from './prepare.js'

// EAS Build로 만든 Android APK (app/eas.json preview 프로필). APK 파일은 저장소에 넣지 않고 링크만 건다.
const APK_URL = 'https://expo.dev/artifacts/eas/Owmt50vX-4gLvTn1y6bbuESrDU6cN8t6Jpm1BJL14A8.apk'

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function App() {
  const [file, setFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [analyzeError, setAnalyzeError] = useState('')
  const [converted, setConverted] = useState(false) // MPO(HDR 등) JPEG를 일반 JPEG로 바꿔 보냈는지
  const inputRef = useRef(null)
  const inFlightRef = useRef(false) // 상태 갱신 전 연속 클릭까지 막는다
  const abortRef = useRef(null)

  // 미리보기 URL은 브라우저 메모리에만 존재. 교체·언마운트 시 해제한다.
  useEffect(() => {
    if (!previewUrl) return undefined
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  // 화면을 떠나면 진행 중인 요청을 취소한다
  useEffect(() => () => abortRef.current?.abort(), [])

  function clearResult() {
    setResult(null)
    setAnalyzeError('')
    setConverted(false)
  }

  function selectFile(selected) {
    if (loading) return
    setNotice('')
    if (!selected) return
    if (!isAllowedImage(selected)) {
      setError('JPEG, PNG, WebP 형식의 이미지만 분석할 수 있습니다. (HEIC 등은 JPEG로 변환해 주세요)')
      return
    }
    if (selected.size > MAX_SIZE_BYTES) {
      setError('10MB 이하의 이미지만 선택할 수 있습니다.')
      return
    }
    setError('')
    clearResult() // 이전 이미지의 결과가 새 이미지 옆에 남지 않게
    setFile(selected)
    setPreviewUrl(URL.createObjectURL(selected))
  }

  function handleInputChange(e) {
    selectFile(e.target.files?.[0])
    e.target.value = '' // 같은 파일을 다시 골라도 change가 발생하도록
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragging(false)
    selectFile(e.dataTransfer.files?.[0])
  }

  function handleReset() {
    if (loading) return
    setFile(null)
    setPreviewUrl(null)
    setError('')
    setNotice('')
    clearResult()
  }

  async function handleAnalyze() {
    if (!file || inFlightRef.current) return
    inFlightRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setNotice('')
    clearResult()
    try {
      // 서버가 MPO로 거절하는 JPEG(iPhone HDR 사진 등)만 일반 JPEG로 바꾼다. 나머지는 원본 그대로 (prepare.js)
      const prepared = await prepareUpload(file)
      const data = await analyzeImage(prepared.file, { signal: controller.signal })
      setConverted(prepared.converted)
      setResult(data)
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'aborted') return
      // 오류가 나도 선택한 이미지는 그대로 두어 바로 다시 시도할 수 있게 한다
      setAnalyzeError(
        err instanceof ApiError || err instanceof PrepareError
          ? err.message
          : '알 수 없는 오류가 발생했습니다. 다시 시도해 주세요.',
      )
    } finally {
      inFlightRef.current = false
      abortRef.current = null
      setLoading(false)
    }
  }

  return (
    <div className="page">
      <header className="header">
        <h1>TraceLens</h1>
        <p>여러 AI 탐지 모델의 결과를 함께 참고해, 이미지에 남은 AI 생성 흔적을 분석합니다</p>
        <div className="app-download">
          <a className="btn btn-download" href={APK_URL} target="_blank" rel="noopener noreferrer">
            Android 앱 다운로드
          </a>
          <p className="app-download-hint">
            Android 휴대폰에 APK 파일로 설치하는 앱입니다. 설치할 때 &lsquo;출처를 알 수 없는 앱&rsquo; 허용이
            필요할 수 있습니다. (iPhone 미지원)
          </p>
        </div>
      </header>

      <main className="content">
        <section className="card" aria-labelledby="upload-title">
          <h2 id="upload-title">이미지 업로드</h2>

          <div
            className={`dropzone${dragging ? ' is-dragging' : ''}${previewUrl ? ' has-image' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              if (!loading) setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            {previewUrl ? (
              <img className="preview" src={previewUrl} alt="선택한 이미지 미리보기" />
            ) : (
              <div className="dropzone-empty">
                <p className="dropzone-title">이미지를 여기에 끌어다 놓거나</p>
                <p className="dropzone-hint">JPG, PNG, WEBP · 최대 10MB</p>
              </div>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept={ALLOWED_TYPES.join(',')}
            onChange={handleInputChange}
            hidden
          />

          {file && (
            <p className="file-info">
              {file.name} · {formatSize(file.size)}
            </p>
          )}
          {error && (
            <p className="message message-error" role="alert">
              {error}
            </p>
          )}

          <div className="actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => inputRef.current?.click()}
              disabled={loading}
            >
              {file ? '다른 이미지 선택' : '이미지 선택'}
            </button>
            {file && (
              <button type="button" className="btn btn-ghost" onClick={handleReset} disabled={loading}>
                지우기
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleAnalyze}
              disabled={!file || loading}
              aria-busy={loading}
            >
              {loading ? '분석 중…' : '분석하기'}
            </button>
          </div>
          <p className="privacy-note">
            원본 이미지는 서버에 저장하지 않으며, 분석 후 폐기합니다. 이 웹 페이지는 분석 기록을 남기지 않습니다.
          </p>
        </section>

        <section className="card" aria-labelledby="result-title">
          <h2 id="result-title">분석 결과</h2>
          <div className={`result${result ? ' has-result' : ''}`} aria-live="polite" aria-busy={loading}>
            {loading ? (
              <div className="loading">
                <span className="spinner" aria-hidden="true" />
                <p>이미지를 분석하고 있습니다. 모델 3개를 차례로 실행해 수십 초가 걸릴 수 있습니다.</p>
              </div>
            ) : analyzeError ? (
              <p className="message message-error" role="alert">
                {analyzeError}
              </p>
            ) : result ? (
              <>
                {converted && (
                  <p className="message message-info convert-note">
                    HDR 정보가 함께 저장된 사진(iPhone HDR 등)이라 기본 이미지만 남긴 JPEG로 분석했습니다. 기본 이미지의
                    픽셀 데이터와 해상도는 유지되며, HDR 보조 이미지는 분석에 사용되지 않습니다.
                  </p>
                )}
                <ResultView result={result} />
              </>
            ) : notice ? (
              <p className="message message-info">{notice}</p>
            ) : (
              <p className="result-empty">
                {file ? '분석하기 버튼을 누르면 결과가 여기에 표시됩니다.' : '이미지를 선택하면 결과가 여기에 표시됩니다.'}
              </p>
            )}
          </div>
          <p className="disclaimer">
            이 결과는 참고 정보이며, 이미지의 진위나 AI 생성 여부를 확정적으로 판별하지 않습니다. 모델별 결과는 서로
            다를 수 있고, 모델 주목 영역(히트맵)은 참고용 시각화입니다.
          </p>
        </section>
      </main>
    </div>
  )
}

export default App
