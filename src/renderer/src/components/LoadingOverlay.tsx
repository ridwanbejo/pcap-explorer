import type { LoadingState } from '../store'

const PHASE_TEXT: Record<LoadingState['phase'], string> = {
  reading: 'Reading file…',
  parsing: 'Parsing packets…',
  analyzing: 'Building network topology…'
}

export function LoadingOverlay({ loading }: { loading: LoadingState }) {
  return (
    <div className="modal-backdrop" role="alertdialog" aria-busy="true" aria-label="Loading packet capture">
      <div className="modal loading-modal">
        <div className="spinner" />
        <h2>Loading packet capture</h2>
        <div className="loading-file" title={loading.fileName}>
          {loading.fileName}
        </div>
        <div className="progress">
          <div className="progress-fill" style={{ width: `${Math.max(3, loading.percent)}%` }} />
        </div>
        <div className="loading-phase">
          <span>{PHASE_TEXT[loading.phase]}</span>
          <span>{Math.round(loading.percent)}%</span>
        </div>
      </div>
    </div>
  )
}
