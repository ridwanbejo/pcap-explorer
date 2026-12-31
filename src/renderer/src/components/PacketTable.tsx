import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import {
  exportPacketsCsv,
  maxBottomHeight,
  selectNode,
  selectPacket,
  setTableFilter,
  sortTableBy,
  toggleMaximizeBottom,
  toggleMinimizeBottom
} from '../actions'
import { FAIL_COLOR, KIND_NAME } from '../scene/colors'
import { BOTTOM_HEADER_H, BOTTOM_RESERVED_H, get, NO_FILTER, set, useStore } from '../store'
import type { SortKey } from '../store'
import { PacketDetailPanel } from './PacketDetail'
import { collator, direction, endpoint, filterAndSort, isFiltering, scopeOf } from '../tableRows'

const ROW_H = 24
const OVERSCAN = 6

/** Bottom bar: all packets, or only the packets flowing from / to / through the clicked node. */
export function PacketTable() {
  const capture = useStore((s) => s.capture)
  const selected = useStore((s) => s.selectedNode)
  const selectedPacket = useStore((s) => s.selectedPacket)
  const height = useStore((s) => s.bottomHeight)
  const filter = useStore((s) => s.tableFilter)
  const sort = useStore((s) => s.tableSort)

  // packets for the chosen node (or all), before the table filters, so the failed count stays visible
  const scope = useMemo(() => scopeOf(capture, selected), [capture, selected])
  const protocols = useMemo(() => [...new Set(scope.map((p) => p.protocol))].sort(collator.compare), [scope])
  const rows = useMemo(() => filterAndSort(scope, filter, sort), [scope, filter, sort])
  const filtering = isFiltering(filter)
  // row position of every packet, for keyboard navigation (rows may be sorted in any order)
  const rowIndex = useMemo(() => new Map(rows.map((p, i) => [p.no, i])), [rows])
  const indexOfPacket = (no: number | null) => (no === null ? -1 : (rowIndex.get(no) ?? -1))

  const failedRows = useMemo(() => scope.reduce((n, p) => n + (p.failed ? 1 : 0), 0), [scope])

  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewH, setViewH] = useState(200)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewH(el.clientHeight))
    ro.observe(el)
    setViewH(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  // a new node filter or capture starts at the top
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
    setScrollTop(0)
  }, [selected, capture, filter, sort])

  if (!capture) return null
  const node = selected === null ? null : capture.nodes[selected]
  const collapsed = height <= BOTTOM_HEADER_H + 4
  const maximized = height >= maxBottomHeight() - 4

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN)
  const visible = rows.slice(first, last)
  const cols = node ? 'cols with-dir' : 'cols'

  const scrollToRow = (i: number) => {
    const el = scroller.current
    if (!el) return
    const top = i * ROW_H
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight
  }

  /** jump to the next / previous failed packet after the selected one (works in the full list too) */
  const jumpFailed = (dir: 1 | -1) => {
    if (rows.length === 0) return
    const cur = indexOfPacket(selectedPacket)
    let i = cur < 0 ? (dir === 1 ? -1 : rows.length) : cur
    for (let n = 0; n < rows.length; n++) {
      i = (i + dir + rows.length) % rows.length
      if (rows[i].failed) {
        selectPacket(rows[i].no)
        scrollToRow(i)
        return
      }
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (rows.length === 0) return
    const cur = indexOfPacket(selectedPacket)
    const page = Math.max(1, Math.floor(viewH / ROW_H) - 1)
    let next: number
    switch (e.key) {
      case 'ArrowDown':
        next = Math.min(rows.length - 1, cur + 1)
        break
      case 'ArrowUp':
        next = Math.max(0, cur < 0 ? 0 : cur - 1)
        break
      case 'PageDown':
        next = Math.min(rows.length - 1, Math.max(0, cur) + page)
        break
      case 'PageUp':
        next = Math.max(0, Math.max(0, cur) - page)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = rows.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    if (next !== cur) {
      selectPacket(rows[next].no)
      scrollToRow(next)
    }
  }

  const onResizeStart = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    const startY = e.clientY
    const startH = get().bottomHeight
    el.setPointerCapture(e.pointerId)
    // drag freely from "title bar only" up to almost the whole window
    const move = (ev: globalThis.PointerEvent) => {
      set({ bottomHeight: Math.min(maxBottomHeight(), Math.max(BOTTOM_HEADER_H, startH + (startY - ev.clientY))) })
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      const h = get().bottomHeight
      if (h < 90) {
        // dragged almost all the way down: snap to the minimized title bar
        set({ bottomHeight: BOTTOM_HEADER_H })
      } else if (h < maxBottomHeight() - 4) {
        set({ bottomRestore: h })
      }
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  return (
    <section className="bottom" style={{ height, maxHeight: `calc(100vh - ${BOTTOM_RESERVED_H}px)` }}>
      <div
        className="resize-handle"
        title="Drag to resize · double-click to maximize / restore"
        onPointerDown={onResizeStart}
        onDoubleClick={toggleMaximizeBottom}
      />
      <header className="bottom-head">
        {node ? (
          <>
            <b>
              {KIND_NAME[node.kind]} {node.label}
            </b>
            {node.sublabel && node.sublabel !== node.label ? <span className="muted">{node.sublabel}</span> : null}
            <span className="muted">
              {rows.length.toLocaleString()}
              {filtering ? ` of ${scope.length.toLocaleString()}` : ''} packets flowing from / to / through this node
            </span>
            <button className="link-btn" onClick={() => selectNode(null)}>
              Show all packets
            </button>
          </>
        ) : (
          <>
            <b>All packets</b>
            <span className="muted">
              {rows.length.toLocaleString()}
              {filtering ? ` of ${scope.length.toLocaleString()}` : ''} packets — click a node to filter, click a packet for details
            </span>
          </>
        )}
        {failedRows > 0 && (
          <>
            <button
              className={`link-btn fail-filter${filter.status === 'failed' ? ' on' : ''}`}
              style={{ color: FAIL_COLOR }}
              title={filter.status === 'failed' ? 'Showing only failed packets: click to show all' : 'Click to show only the failed packets'}
              onClick={() => setTableFilter({ status: filter.status === 'failed' ? 'all' : 'failed' })}
            >
              ✖ {failedRows} failed {filter.status === 'failed' ? '(showing only these)' : '– show only'}
            </button>
            <button className="link-btn" title="Previous failed packet" onClick={() => jumpFailed(-1)}>
              ◂ Prev
            </button>
            <button className="link-btn" title="Next failed packet" onClick={() => jumpFailed(1)}>
              Next ▸
            </button>
          </>
        )}
        <span className="spacer" />
        <button className="link-btn head-btn" title="Save the rows shown (filtered and sorted) as a CSV file" onClick={exportPacketsCsv}>
          ⇩ Export CSV
        </button>
        <button className="link-btn head-btn" title="Collapse to the title bar / restore" onClick={toggleMinimizeBottom}>
          {collapsed ? '▴ Restore' : '▾ Minimize'}
        </button>
        <button className="link-btn head-btn" title="Make the table as tall as possible / restore" onClick={toggleMaximizeBottom}>
          {maximized ? '⤡ Restore size' : '⤢ Maximize'}
        </button>
      </header>

      <div className="bottom-body">
        <div className="table-wrap">
          <div className="filter-bar">
            <input
              placeholder="Filter source…"
              value={filter.src}
              onChange={(e) => setTableFilter({ src: e.target.value })}
              aria-label="Filter by source"
            />
            <input
              placeholder="Filter destination…"
              value={filter.dst}
              onChange={(e) => setTableFilter({ dst: e.target.value })}
              aria-label="Filter by destination"
            />
            <select
              value={filter.protocol}
              onChange={(e) => setTableFilter({ protocol: e.target.value })}
              aria-label="Filter by protocol"
            >
              <option value="">All protocols</option>
              {protocols.map((pr) => (
                <option key={pr} value={pr}>
                  {pr}
                </option>
              ))}
            </select>
            <select
              value={filter.status}
              onChange={(e) => setTableFilter({ status: e.target.value as 'all' | 'ok' | 'failed' })}
              aria-label="Filter by status"
            >
              <option value="all">Any status</option>
              <option value="ok">✔ OK only</option>
              <option value="failed">✖ Failed only</option>
            </select>
            {filtering && (
              <button className="link-btn" onClick={() => set({ tableFilter: NO_FILTER })}>
                Clear filters
              </button>
            )}
          </div>

          <div className={`${cols} thead`}>
            {(
              [
                ['no', 'No.'],
                ['time', 'Time (s)'],
                ['src', 'Source'],
                ['dst', 'Destination'],
                ['protocol', 'Protocol'],
                ['length', 'Length']
              ] as [SortKey, string][]
            ).map(([key, label]) => (
              <SortHeader key={key} id={key} label={label} />
            ))}
            {node && <span>Dir</span>}
            <span>Info</span>
            <SortHeader id="status" label="Status" />
          </div>

          <div
            className="tbody"
            ref={scroller}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          >
            <div style={{ height: rows.length * ROW_H, position: 'relative' }}>
              <div style={{ position: 'absolute', top: first * ROW_H, left: 0, right: 0 }}>
                {visible.map((p) => (
                  <div
                    key={p.no}
                    className={`${cols} row${p.failed ? ' failed' : ''}${p.no === selectedPacket ? ' selected' : ''}`}
                    style={{ height: ROW_H }}
                    onClick={() => {
                      selectPacket(p.no === selectedPacket ? null : p.no)
                      scroller.current?.focus()
                    }}
                  >
                    <span>{p.no}</span>
                    <span>{p.rel.toFixed(6)}</span>
                    <span title={endpoint(p.srcIp, p.srcPort, p.srcMac)}>{endpoint(p.srcIp, p.srcPort, p.srcMac)}</span>
                    <span title={endpoint(p.dstIp, p.dstPort, p.dstMac)}>{endpoint(p.dstIp, p.dstPort, p.dstMac)}</span>
                    <span>{p.protocol}</span>
                    <span>{p.length}</span>
                    {node && selected !== null && <span className={`dir ${direction(p, selected)}`}>{direction(p, selected)}</span>}
                    <span title={p.info}>{p.info}</span>
                    <span className={p.failed ? 'bad' : 'ok'} title={p.failReason}>
                      {p.failed ? `✖ ${p.failReason ?? 'Failed'}` : '✔ OK'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            {rows.length === 0 && (
              <div className="empty-rows">{filtering ? 'No packets match the filters.' : 'No packets for this node.'}</div>
            )}
          </div>
        </div>

        {selectedPacket !== null && <PacketDetailPanel />}
      </div>
    </section>
  )
}

/** column title that sorts the table when clicked (ascending, descending, then packet order) */
function SortHeader({ id, label }: { id: SortKey; label: string }) {
  const sort = useStore((s) => s.tableSort)
  const active = sort.key === id
  return (
    <button
      className={`sort-head${active ? ' active' : ''}`}
      title={`Sort by ${label.toLowerCase()}`}
      onClick={() => sortTableBy(id)}
    >
      {label}
      {active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
    </button>
  )
}
