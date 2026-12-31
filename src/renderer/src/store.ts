import { create } from 'zustand'
import type { CaptureResult, PacketDetail } from '@shared/types'

export type Tool = 'rotate' | 'pan' | 'zoom'

export type SortKey = 'no' | 'time' | 'src' | 'dst' | 'protocol' | 'length' | 'status'
export interface TableFilter {
  /** text matched against the source IP:port / MAC */
  src: string
  /** text matched against the destination IP:port / MAC */
  dst: string
  /** exact protocol name, or '' for all */
  protocol: string
  status: 'all' | 'ok' | 'failed'
}
export const NO_FILTER: TableFilter = { src: '', dst: '', protocol: '', status: 'all' }

/** height of the packet table when minimized to just its title bar */
export const BOTTOM_HEADER_H = 38
/** space that must stay free for the 3D view and playback bar above the table */
export const BOTTOM_RESERVED_H = 190
export const SPACING_MIN = 1
export const SPACING_MAX = 4

export type CameraCommandType =
  | 'zoom-in'
  | 'zoom-out'
  | 'rotate-left'
  | 'rotate-right'
  | 'rotate-up'
  | 'rotate-down'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'reset'

export interface CameraCommand {
  type: CameraCommandType
  nonce: number
}

export interface LoadingState {
  fileName: string
  phase: 'reading' | 'parsing' | 'analyzing'
  percent: number
}

interface AppState {
  capture: CaptureResult | null
  loading: LoadingState | null
  error: string | null
  selectedNode: number | null
  /** packet number ("No." column) shown in the detail panel */
  selectedPacket: number | null
  packetDetail: PacketDetail | null
  detailError: string | null
  bottomHeight: number
  /** the height to go back to after minimizing / maximizing */
  bottomRestore: number
  /** multiplier applied to all node positions */
  spacing: number
  /** nodes the user dragged: index -> position in layout units (before the spacing multiplier) */
  nodeOffsets: Record<number, [number, number, number]>
  /** packet table filter and sort order */
  tableFilter: TableFilter
  tableSort: { key: SortKey; dir: 'asc' | 'desc' }

  tool: Tool
  autoRotate: boolean
  showLabels: boolean
  showBottom: boolean
  showSidebar: boolean

  playing: boolean
  speed: number

  cameraCommand: CameraCommand | null
}

export const useStore = create<AppState>(() => ({
  capture: null,
  loading: null,
  error: null,
  selectedNode: null,
  selectedPacket: null,
  packetDetail: null,
  detailError: null,
  bottomHeight: 320,
  bottomRestore: 320,
  spacing: 1,
  nodeOffsets: {},
  tableFilter: NO_FILTER,
  tableSort: { key: 'no', dir: 'asc' },

  tool: 'rotate',
  autoRotate: false,
  showLabels: true,
  showBottom: true,
  showSidebar: true,

  playing: true,
  speed: 1,

  cameraCommand: null
}))

export const set = useStore.setState
export const get = useStore.getState
