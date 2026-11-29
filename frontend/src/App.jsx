import { useEffect, useRef, useState } from 'react'
import './App.css'

const MAX_SIZE_BYTES = 10 * 1024 * 1024 // 서버 제한(413)과 동일하게 10MB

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
  const inputRef = useRef(null)

  // 미리보기 URL은 브라우저 메모리에만 존재. 교체·언마운트 시 해제한다.
  useEffect(() => {
    if (!previewUrl) return undefined
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  function selectFile(selected) {
    setNotice('')
    if (!selected) return
    if (!selected.type.startsWith('image/')) {
      setError('이미지 파일만 선택할 수 있습니다.')
      return
    }
    if (selected.size > MAX_SIZE_BYTES) {
      setError('10MB 이하의 이미지만 선택할 수 있습니다.')
      return
    }
    setError('')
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
    setFile(null)
    setPreviewUrl(null)
    setError('')
    setNotice('')
  }

  function handleAnalyze() {
    setNotice('분석 기능은 아직 준비 중입니다. 서버 연동 후 사용할 수 있습니다.')
  }

  return (
    <div className="page">
      <header className="header">
        <h1>AI Image Detector</h1>
        <p>AI 생성 이미지와 실제 사진을 판별하는 서비스</p>
      </header>

      <main className="content">
        <section className="card" aria-labelledby="upload-title">
          <h2 id="upload-title">이미지 업로드</h2>

          <div
            className={`dropzone${dragging ? ' is-dragging' : ''}${previewUrl ? ' has-image' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            {previewUrl ? (
              <img className="preview" src={previewUrl} alt="선택한 이미지 미리보기" />
            ) : (
              <div className="dropzone-empty">
                <p className="dropzone-title">이미지를 여기에 끌어다 놓거나</p>
                <p className="dropzone-hint">JPG, PNG, WEBP 등 · 최대 10MB</p>
              </div>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept="image/*"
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
            <button type="button" className="btn btn-secondary" onClick={() => inputRef.current?.click()}>
              {file ? '다른 이미지 선택' : '이미지 선택'}
            </button>
            {file && (
              <button type="button" className="btn btn-ghost" onClick={handleReset}>
                지우기
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={handleAnalyze} disabled={!file}>
              분석하기
            </button>
          </div>
        </section>

        <section className="card" aria-labelledby="result-title">
          <h2 id="result-title">분석 결과</h2>
          <div className="result" aria-live="polite">
            {notice ? (
              <p className="message message-info">{notice}</p>
            ) : (
              <p className="result-empty">
                {file ? '분석하기 버튼을 누르면 결과가 여기에 표시됩니다.' : '이미지를 선택하면 결과가 여기에 표시됩니다.'}
              </p>
            )}
          </div>
          <p className="disclaimer">
            이 결과는 참고용이며, AI 생성 여부를 단정하지 않습니다.
          </p>
        </section>
      </main>
    </div>
  )
}

export default App
