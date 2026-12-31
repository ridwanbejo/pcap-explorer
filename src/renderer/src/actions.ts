// All state-changing operations live here so menu items, buttons and shortcuts share one code path.

import { resolveNode } from '@shared/clearance'
import type { CaptureResult, MenuAction, SavedLayout } from '@shared/types'
import { packetsToCsv } from './csv'
import { filterAndSort, isFiltering, scopeOf } from './tableRows'
import { scenePositions } from './scene/positions'
import { clock, configureClock, SPEEDS } from './playback'
import { BOTTOM_HEADER_H, BOTTOM_RESERVED_H, get, NO_FILTER, set, SPACING_MAX, SPACING_MIN } from './store'
import type { SortKey, TableFilter } from './store'
import type { CameraCommandType } from './store'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Electron wraps errors thrown in the main process; strip the noisy prefix. */
function cleanError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export async function openCapturePath(path: string): Promise<void> {
  if (get().loading) return
  const fileName = path.split(/[\\/]/).pop() ?? path
  set({ loading: { fileName, phase: 'reading', percent: 0 }, error: null })
  const started = performance.now()
  try {
    const capture = await window.pcapApi.loadPcap(path)
    // positions the user saved for this file last time (a failure here must not stop the file from opening)
    const saved = await window.pcapApi.loadLayout(capture.filePath, capture.fileSize).catch(() => null)
    const restored = restoreLayout(capture, saved)
    // keep the popup up long enough to be noticed even for tiny files
    const wait = 650 - (performance.now() - started)
    if (wait > 0) await sleep(wait)
    configureClock(capture)
    selectPacket(null)
    set({
      capture,
      selectedNode: null,
      nodeOffsets: restored.offsets,
      spacing: restored.spacing,
      tableFilter: NO_FILTER,
      tableSort: { key: 'no', dir: 'asc' },
      loading: null,
      playing: true,
      speed: 1
    })
    window.pcapApi.setCaptureLoaded(true)
  } catch (e) {
    set({ loading: null, error: cleanError(e) })
  }
}

export async function openCaptureDialog(): Promise<void> {
  if (get().loading) return
  const path = await window.pcapApi.openDialog()
  if (path) await openCapturePath(path)
}

export function closeCapture(): void {
  configureClock(null)
  selectPacket(null)
  set({ capture: null, selectedNode: null, nodeOffsets: {}, tableFilter: NO_FILTER, tableSort: { key: 'no', dir: 'asc' }, playing: true, speed: 1 })
  window.pcapApi.setCaptureLoaded(false)
}

export function setTableFilter(patch: Partial<TableFilter>): void {
  set({ tableFilter: { ...get().tableFilter, ...patch } })
}

/** clicking a column header: ascending, then descending, then back to packet order */
export function sortTableBy(key: SortKey): void {
  const cur = get().tableSort
  if (cur.key !== key) set({ tableSort: { key, dir: 'asc' } })
  else if (cur.dir === 'asc') set({ tableSort: { key, dir: 'desc' } })
  else set({ tableSort: { key: 'no', dir: 'asc' } })
}

/** saved layouts are keyed by node id: map them back to this capture's node indices, dropping unknown ids */
function restoreLayout(
  capture: CaptureResult,
  saved: SavedLayout | null
): { offsets: Record<number, [number, number, number]>; spacing: number } {
  if (!saved) return { offsets: {}, spacing: 1 }
  const index = new Map(capture.nodes.map((n, i) => [n.id, i]))
  const offsets: Record<number, [number, number, number]> = {}
  for (const [id, p] of Object.entries(saved.nodes)) {
    const i = index.get(id)
    if (i !== undefined) offsets[i] = p
  }
  return { offsets, spacing: Math.min(SPACING_MAX, Math.max(SPACING_MIN, saved.spacing)) }
}

/** the other direction, for saving; null when nothing differs from the default layout */
export function currentLayout(): SavedLayout | null {
  const { capture, nodeOffsets, spacing } = get()
  if (!capture) return null
  const nodes: SavedLayout['nodes'] = {}
  for (const [key, p] of Object.entries(nodeOffsets)) {
    const node = capture.nodes[Number(key)]
    if (node) nodes[node.id] = p
  }
  return Object.keys(nodes).length === 0 && spacing === 1 ? null : { spacing, nodes }
}

/** save the rows the table is showing (filtered, sorted) as a CSV file */
export async function exportPacketsCsv(): Promise<void> {
  const s = get()
  if (!s.capture) return
  const rows = filterAndSort(scopeOf(s.capture, s.selectedNode), s.tableFilter, s.tableSort)
  const base = s.capture.fileName.replace(/\.(pcapng|pcap|cap)$/i, '')
  const suffix = s.selectedNode !== null ? `-${s.capture.nodes[s.selectedNode].label}` : ''
  const name = `${base}${suffix}${isFiltering(s.tableFilter) ? '-filtered' : '-packets'}.csv`
  try {
    await window.pcapApi.exportCsv(name, packetsToCsv(rows, s.selectedNode))
  } catch (e) {
    set({ error: `Could not export the CSV file: ${cleanError(e)}` })
  }
}

export function resetNodePositions(): void {
  set({ nodeOffsets: {} })
}

export function selectNode(index: number | null): void {
  set({ selectedNode: index })
}

let detailToken = 0

/** Select a packet (by its "No.") and load its layer breakdown + bytes; null clears the selection. */
export function selectPacket(no: number | null): void {
  const token = ++detailToken
  set({ selectedPacket: no, packetDetail: null, detailError: null })
  if (no === null) return
  window.pcapApi
    .getPacketDetail(no)
    .then((detail) => {
      if (token === detailToken) set({ packetDetail: detail })
    })
    .catch((e) => {
      if (token === detailToken) set({ detailError: cleanError(e) })
    })
}

/** Move the playhead to the packet and start playing, so it can be watched flying through the network. */
export function playFromPacket(no: number): void {
  const p = get().capture?.packets[no - 1]
  if (!p) return
  clock.t = Math.max(0, p.rel)
  setPlaying(true)
}

export function cameraCommand(type: CameraCommandType): void {
  set({ cameraCommand: { type, nonce: Math.random() } })
}

export function setPlaying(playing: boolean): void {
  clock.playing = playing
  set({ playing })
}

export function togglePlaying(): void {
  setPlaying(!clock.playing)
}

export function restart(): void {
  clock.t = 0
  setPlaying(true)
}

export function setSpeed(speed: number): void {
  clock.speed = speed
  set({ speed })
}

export function stepSpeed(direction: 1 | -1): void {
  const i = SPEEDS.indexOf(clock.speed)
  const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? SPEEDS.indexOf(1) : i) + direction))]
  setSpeed(next)
}

export function setSpacing(value: number): void {
  const spacing = Math.round(Math.min(SPACING_MAX, Math.max(SPACING_MIN, value)) * 100) / 100
  const { capture, nodeOffsets } = get()
  // nodes the user placed by hand are stored in layout units, so a smaller spacing pulls them closer:
  // push any that now touch something back out
  let offsets = nodeOffsets
  if (capture && Object.keys(nodeOffsets).length > 0 && spacing < get().spacing) {
    const pos = scenePositions(capture, nodeOffsets, spacing)
    offsets = { ...nodeOffsets }
    for (const key of Object.keys(nodeOffsets)) {
      const i = Number(key)
      const ok = resolveNode(i, pos, capture.edges)
      pos[i] = ok
      offsets[i] = [ok[0] / spacing, ok[1] / spacing, ok[2] / spacing]
    }
  }
  set({ spacing, nodeOffsets: offsets })
}

export const maxBottomHeight = () => Math.max(BOTTOM_HEADER_H + 120, window.innerHeight - BOTTOM_RESERVED_H)

const isCollapsed = (h: number) => h <= BOTTOM_HEADER_H + 4

/** remember the current height (if it is a "real" one) so Restore can return to it */
function rememberBottom(): void {
  const h = get().bottomHeight
  if (!isCollapsed(h) && h < maxBottomHeight() - 4) set({ bottomRestore: h })
}

export function minimizeBottom(): void {
  rememberBottom()
  set({ showBottom: true, bottomHeight: BOTTOM_HEADER_H })
}

export function restoreBottom(): void {
  set({ showBottom: true, bottomHeight: Math.min(maxBottomHeight(), Math.max(220, get().bottomRestore)) })
}

export function toggleMinimizeBottom(): void {
  if (isCollapsed(get().bottomHeight)) restoreBottom()
  else minimizeBottom()
}

export function toggleMaximizeBottom(): void {
  const max = maxBottomHeight()
  if (get().bottomHeight >= max - 4) restoreBottom()
  else {
    rememberBottom()
    set({ showBottom: true, bottomHeight: max })
  }
}

export function handleMenuAction(a: MenuAction): void {
  const s = get()
  switch (a.type) {
    case 'open':
      void openCaptureDialog()
      break
    case 'open-path':
      if (a.path) void openCapturePath(a.path)
      break
    case 'close-capture':
      closeCapture()
      break
    case 'zoom-in':
      cameraCommand('zoom-in')
      break
    case 'zoom-out':
      cameraCommand('zoom-out')
      break
    case 'reset-view':
      cameraCommand('reset')
      break
    case 'toggle-bottom':
      set({ showBottom: !s.showBottom })
      break
    case 'export-csv':
      void exportPacketsCsv()
      break
    case 'toggle-bottom-maximize':
      toggleMaximizeBottom()
      break
    case 'spacing-up':
      setSpacing(s.spacing + 0.25)
      break
    case 'spacing-down':
      setSpacing(s.spacing - 0.25)
      break
    case 'toggle-sidebar':
      set({ showSidebar: !s.showSidebar })
      break
    case 'toggle-labels':
      set({ showLabels: !s.showLabels })
      break
    case 'toggle-auto-rotate':
      set({ autoRotate: !s.autoRotate })
      break
    case 'play-pause':
      togglePlaying()
      break
    case 'restart':
      restart()
      break
    case 'speed-up':
      stepSpeed(1)
      break
    case 'speed-down':
      stepSpeed(-1)
      break
  }
}
