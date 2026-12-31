// Docked panel for the packet selected in the table: summary, Wireshark-style layer tree and a hex dump.
// Clicking a field (or a layer title) highlights its bytes in the hex dump.

import { useEffect, useState } from 'react'
import { playFromPacket, selectPacket } from '../actions'
import { FAIL_COLOR } from '../scene/colors'
import { useStore } from '../store'

interface Range {
  start: number
  end: number
}

const MAX_HEX_BYTES = 2048

function HexDump({ bytes, hl }: { bytes: Uint8Array; hl: Range | null }) {
  const shown = Math.min(bytes.length, MAX_HEX_BYTES)
  const rows: number[] = []
  for (let o = 0; o < shown; o += 16) rows.push(o)

  return (
    <div className="hex">
      {rows.map((o) => {
        const cells = []
        const chars = []
        for (let i = o; i < Math.min(o + 16, shown); i++) {
          const on = hl !== null && i >= hl.start && i < hl.end
          const b = bytes[i]
          cells.push(
            <span key={i} className={on ? 'hl' : undefined}>
              {b.toString(16).padStart(2, '0')}
            </span>
          )
          chars.push(
            <span key={i} className={on ? 'hl' : undefined}>
              {b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.'}
            </span>
          )
        }
        return (
          <div key={o} className="hex-row">
            <span className="hex-off">{o.toString(16).padStart(4, '0')}</span>
            <span className="hex-bytes">{cells}</span>
            <span className="hex-ascii">{chars}</span>
          </div>
        )
      })}
      {bytes.length > shown && <div className="muted">… {bytes.length - shown} more bytes not shown</div>}
    </div>
  )
}

function copyHex(bytes: Uint8Array): void {
  const text = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')
  void navigator.clipboard?.writeText(text).catch(() => undefined)
}

export function PacketDetailPanel() {
  const no = useStore((s) => s.selectedPacket)
  const capture = useStore((s) => s.capture)
  const detail = useStore((s) => s.packetDetail)
  const error = useStore((s) => s.detailError)
  const [hl, setHl] = useState<Range | null>(null)

  useEffect(() => setHl(null), [no])

  const pkt = capture && no !== null ? capture.packets[no - 1] : undefined
  if (!capture || !pkt || no === null) return null

  const route = pkt.path.map((i) => capture.nodes[i].label).join('  →  ')

  return (
    <aside className="detail" aria-label={`Packet ${no} details`}>
      <header className="detail-head">
        <b>Packet {no}</b>
        <span className="badge">{pkt.protocol}</span>
        {pkt.failed && (
          <span className="badge bad" style={{ background: FAIL_COLOR }}>
            failed
          </span>
        )}
        <span className="spacer" />
        <button className="link-btn" title="Move the playhead here and play" onClick={() => playFromPacket(no)}>
          ▶ Play from here
        </button>
        <button className="icon-btn small" title="Close (Esc)" onClick={() => selectPacket(null)}>
          ✕
        </button>
      </header>

      <div className="detail-scroll">
        <div className="detail-summary">
          <span>Time</span>
          <b>{pkt.rel.toFixed(6)} s</b>
          <span>Length</span>
          <b>{pkt.length} bytes</b>
          {route && (
            <>
              <span>Route</span>
              <b>{route}</b>
            </>
          )}
        </div>
        <div className="detail-info" title={pkt.info}>
          {pkt.info}
        </div>
        {pkt.failed && <div className="detail-fail">✖ {pkt.failReason ?? 'Failed'}</div>}

        {error && <div className="detail-fail">Could not load the packet bytes: {error}</div>}
        {!detail && !error && <div className="muted pad">Loading packet…</div>}

        {detail && (
          <>
            <h5>Layers</h5>
            {detail.layers.map((l, i) => (
              <details key={`${no}-${i}`} open={l.name !== 'Frame'} className="layer">
                <summary onClick={() => setHl({ start: l.start, end: l.end })}>
                  <b>{l.name}</b>
                  <span className="muted"> — {l.summary}</span>
                </summary>
                {l.fields.map((f, k) => {
                  const active = hl !== null && hl.start === f.start && hl.end === f.end
                  return (
                    <div
                      key={k}
                      className={`field${active ? ' active' : ''}`}
                      onClick={() => setHl({ start: f.start, end: f.end })}
                    >
                      <span className="field-label">{f.label}</span>
                      <span className="field-value">{f.value}</span>
                    </div>
                  )
                })}
              </details>
            ))}

            <h5>
              Bytes
              <button className="link-btn" onClick={() => copyHex(detail.bytes)}>
                Copy hex
              </button>
            </h5>
            <HexDump bytes={detail.bytes} hl={hl} />
          </>
        )}
      </div>
    </aside>
  )
}
