import {
  BAND_ORDER,
  HEATMAP_NOTICE,
  MODELS_NOTICE,
  OVERALL_DESCRIPTION,
  OVERALL_LABEL,
  SEGMENT_LABEL,
  UNCERTAIN_NOTE,
  heatmapCoverageNote,
  modelDisplayName,
  provenanceView,
} from './labels.js'

/** 분석 결과 (숫자 점수 없이 구간만). result는 api.js toResult()의 반환값. */
function ResultView({ result }) {
  const { overall, models, heatmap, provenance, elapsedMs } = result
  const prov = provenanceView(provenance)

  return (
    <div className="result-body">
      <div className={`overall band-${overall}`}>
        <p className="overall-caption">종합 판정</p>
        <p className="overall-label">{OVERALL_LABEL[overall]}</p>
        <p className="overall-desc">{OVERALL_DESCRIPTION[overall]}</p>
        {overall === 'uncertain' && <p className="overall-note">{UNCERTAIN_NOTE}</p>}
      </div>

      <div className="models">
        <h3 className="section-title">모델별 결과</h3>
        <ul className="model-list">
          {models.map((m) => (
            <li key={m.name} className="model-row">
              <span className="model-name">{modelDisplayName(m.name)}</span>
              <span className="segments" role="img" aria-label={`${modelDisplayName(m.name)}: ${SEGMENT_LABEL[m.band]}`}>
                {BAND_ORDER.map((b) => (
                  <span key={b} className={`segment${b === m.band ? ` is-active band-${b}` : ''}`} aria-hidden="true">
                    {SEGMENT_LABEL[b]}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
        <p className="note">{MODELS_NOTICE}</p>
      </div>

      {heatmap && (
        <div className="heatmap">
          <h3 className="section-title">모델 주목 영역 · {modelDisplayName(heatmap.model)}</h3>
          <img className="heatmap-image" src={heatmap.src} alt={`${modelDisplayName(heatmap.model)} 모델 주목 영역`} />
          <div className="legend" aria-label="주목 강도 범례">
            <span className="legend-ramp" aria-hidden="true" />
            <span className="legend-text">파랑 낮음 · 노랑 중간 · 빨강 높음</span>
            <span className="legend-hatch" aria-hidden="true" />
            <span className="legend-text">분석 범위 밖</span>
          </div>
          <p className="note">{heatmapCoverageNote(modelDisplayName(heatmap.model), heatmap.coverage)}</p>
          <p className="note">{HEATMAP_NOTICE}</p>
        </div>
      )}

      <div className="provenance">
        <h3 className="section-title">출처 확인</h3>
        <p className="provenance-title">{prov.title}</p>
        {prov.detail && <p className="note">{prov.detail}</p>}
      </div>

      {elapsedMs != null && <p className="elapsed">처리 시간 {(elapsedMs / 1000).toFixed(1)}초</p>}
    </div>
  )
}

export default ResultView
