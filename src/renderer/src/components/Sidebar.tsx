import type { ReactNode } from 'react'
import { cameraCommand, resetNodePositions, setSpacing } from '../actions'
import { SPACING_MAX, SPACING_MIN, set, useStore } from '../store'
import type { CameraCommandType, Tool } from '../store'

function Btn(props: { title: string; onClick: () => void; active?: boolean; children: ReactNode; wide?: boolean }) {
  return (
    <button
      className={`tool-btn${props.active ? ' active' : ''}${props.wide ? ' wide' : ''}`}
      title={props.title}
      aria-label={props.title}
      aria-pressed={props.active}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  )
}

function Pad(props: { up: CameraCommandType; down: CameraCommandType; left: CameraCommandType; right: CameraCommandType; label: string }) {
  return (
    <div className="dpad">
      <span />
      <Btn title={`${props.label} up`} onClick={() => cameraCommand(props.up)}>
        ▲
      </Btn>
      <span />
      <Btn title={`${props.label} left`} onClick={() => cameraCommand(props.left)}>
        ◀
      </Btn>
      <span className="dpad-center" />
      <Btn title={`${props.label} right`} onClick={() => cameraCommand(props.right)}>
        ▶
      </Btn>
      <span />
      <Btn title={`${props.label} down`} onClick={() => cameraCommand(props.down)}>
        ▼
      </Btn>
      <span />
    </div>
  )
}

const TOOLS: { id: Tool; icon: string; label: string; hint: string }[] = [
  { id: 'rotate', icon: '⟳', label: 'Rotate', hint: 'Left-drag rotates the view' },
  { id: 'pan', icon: '✥', label: 'Pan', hint: 'Left-drag moves the view' },
  { id: 'zoom', icon: '⌕', label: 'Zoom', hint: 'Left-drag zooms in and out' }
]

export function Sidebar() {
  const tool = useStore((s) => s.tool)
  const autoRotate = useStore((s) => s.autoRotate)
  const showLabels = useStore((s) => s.showLabels)
  const spacing = useStore((s) => s.spacing)
  const moved = useStore((s) => Object.keys(s.nodeOffsets).length)

  return (
    <aside className="sidebar">
      <h3>
        View tools
        <button className="link-btn" title="Hide this sidebar (View ▸ Show Tools Sidebar brings it back)" onClick={() => set({ showSidebar: false })}>
          Hide ▸
        </button>
      </h3>

      <section>
        <h4>Mouse tool</h4>
        <div className="tool-row">
          {TOOLS.map((t) => (
            <Btn key={t.id} title={t.hint} active={tool === t.id} onClick={() => set({ tool: t.id })}>
              <span className="tool-icon">{t.icon}</span>
              <span className="tool-label">{t.label}</span>
            </Btn>
          ))}
        </div>
        <p className="hint">Right-drag pans, wheel zooms.</p>
      </section>

      <section>
        <h4>Zoom</h4>
        <div className="tool-row">
          <Btn title="Zoom out" onClick={() => cameraCommand('zoom-out')}>
            −
          </Btn>
          <Btn title="Zoom in" onClick={() => cameraCommand('zoom-in')}>
            ＋
          </Btn>
        </div>
      </section>

      <section>
        <h4>Rotate</h4>
        <Pad label="Rotate" up="rotate-up" down="rotate-down" left="rotate-left" right="rotate-right" />
      </section>

      <section>
        <h4>Pan</h4>
        <Pad label="Pan" up="pan-up" down="pan-down" left="pan-left" right="pan-right" />
      </section>

      <section>
        <h4>Node spacing</h4>
        <input
          className="spacing-slider"
          type="range"
          min={SPACING_MIN}
          max={SPACING_MAX}
          step={0.05}
          value={spacing}
          aria-label="Node spacing"
          onChange={(e) => setSpacing(Number(e.target.value))}
        />
        <div className="spacing-row">
          <span>{spacing.toFixed(2)}×</span>
          <button className="link-btn" onClick={() => setSpacing(1)}>
            Reset
          </button>
        </div>
        <p className="hint">Spread the nodes apart if they are crowded. You can also drag any node to move it; positions are remembered for this file.</p>
        {moved > 0 && (
          <button className="link-btn" onClick={resetNodePositions}>
            Reset {moved} moved node{moved === 1 ? '' : 's'}
          </button>
        )}
      </section>

      <section>
        <h4>View</h4>
        <div className="stack">
          <Btn wide title="Fit the whole network in view" onClick={() => cameraCommand('reset')}>
            ⤢ Reset view
          </Btn>
          <Btn wide title="Slowly orbit around the network" active={autoRotate} onClick={() => set({ autoRotate: !autoRotate })}>
            ⟲ Auto-rotate
          </Btn>
          <Btn wide title="Show or hide node labels" active={showLabels} onClick={() => set({ showLabels: !showLabels })}>
            🏷 Labels
          </Btn>
        </div>
      </section>
    </aside>
  )
}
