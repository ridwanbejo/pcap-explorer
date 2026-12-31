import { useStore } from '../store'
import { FAIL_COLOR, KIND_COLOR, KIND_NAME, OK_COLOR } from '../scene/colors'
import type { NodeKind } from '@shared/types'

const KINDS: NodeKind[] = ['pc', 'server', 'switch', 'ap', 'router', 'internet']

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Capture summary (top-left) and legend (bottom-left) drawn over the 3D view. */
export function InfoOverlay() {
  const capture = useStore((s) => s.capture)
  if (!capture) return null
  const { stats } = capture
  const kindsPresent = new Set(capture.nodes.map((n) => n.kind))

  return (
    <>
      <div className="overlay summary">
        <div className="summary-title" title={capture.filePath}>
          {capture.fileName}
        </div>
        <div className="summary-grid">
          <span>Format</span>
          <b>{capture.format}</b>
          <span>Size</span>
          <b>{fmtBytes(capture.fileSize)}</b>
          <span>Packets</span>
          <b>{stats.total.toLocaleString()}</b>
          <span>Duration</span>
          <b>{capture.duration.toFixed(3)} s</b>
          <span>Nodes</span>
          <b>{capture.nodes.length}</b>
          <span>Failed</span>
          <b style={{ color: stats.failed ? FAIL_COLOR : OK_COLOR }}>{stats.failed}</b>
        </div>
      </div>

      <div className="overlay legend">
        {KINDS.filter((k) => kindsPresent.has(k)).map((k) => (
          <div key={k} className="legend-row">
            <i className="dot" style={{ background: KIND_COLOR[k] }} />
            {KIND_NAME[k]}
          </div>
        ))}
        <div className="legend-row">
          <i className="bar" style={{ background: OK_COLOR }} />
          Link OK
        </div>
        <div className="legend-row">
          <i className="bar" style={{ background: FAIL_COLOR }} />
          Link with failures
        </div>
      </div>
    </>
  )
}
