// Types shared between the Electron main process, the preload script and the renderer.

export type NodeKind = 'pc' | 'server' | 'router' | 'switch' | 'ap' | 'internet' | 'unknown'

export interface PacketRecord {
  /** 1-based packet number, same as Wireshark's "No." column */
  no: number
  /** absolute capture time, seconds since epoch */
  time: number
  /** seconds since the first packet */
  rel: number
  /** original length on the wire, bytes */
  length: number
  srcMac?: string
  dstMac?: string
  srcIp?: string
  dstIp?: string
  srcPort?: number
  dstPort?: number
  protocol: string
  info: string
  ttl?: number
  failed: boolean
  failReason?: string
  /** node indices (into CaptureResult.nodes) the packet travels through, in order */
  path: number[]
  /** edge indices (into CaptureResult.edges) the packet travels over, in order */
  edgePath: number[]
}

export interface TopoNode {
  id: string
  kind: NodeKind
  label: string
  sublabel?: string
  ip?: string
  mac?: string
  /** packets whose path includes this node */
  packets: number
  bytes: number
  /** failed packets whose path includes this node */
  failures: number
  position: [number, number, number]
}

export interface TopoEdge {
  id: string
  a: number
  b: number
  packets: number
  bytes: number
  failures: number
}

export interface CaptureResult {
  fileName: string
  filePath: string
  fileSize: number
  format: 'pcap' | 'pcapng'
  linkType: number
  firstTime: number
  duration: number
  packets: PacketRecord[]
  nodes: TopoNode[]
  edges: TopoEdge[]
  stats: {
    total: number
    failed: number
    protocols: Record<string, number>
  }
}

/** A byte range inside the captured frame (end is exclusive). */
export interface DetailField {
  label: string
  value: string
  start: number
  end: number
}

export interface DetailLayer {
  name: string
  summary: string
  start: number
  end: number
  fields: DetailField[]
}

export interface PacketDetail {
  no: number
  /** the captured bytes of the frame, re-read from the file on demand */
  bytes: Uint8Array
  capLen: number
  origLen: number
  layers: DetailLayer[]
}

export interface LoadProgress {
  phase: 'reading' | 'parsing' | 'analyzing'
  /** overall progress 0..100 */
  percent: number
}

export interface MenuAction {
  type:
    | 'open'
    | 'open-path'
    | 'close-capture'
    | 'zoom-in'
    | 'zoom-out'
    | 'reset-view'
    | 'toggle-bottom'
    | 'toggle-sidebar'
    | 'toggle-labels'
    | 'toggle-auto-rotate'
    | 'play-pause'
    | 'restart'
    | 'speed-up'
    | 'speed-down'
    | 'spacing-up'
    | 'spacing-down'
    | 'toggle-bottom-maximize'
    | 'export-csv'
  path?: string
}

/** Where the user dragged nodes to for one capture file. Keys are node ids, positions are layout units. */
export interface SavedLayout {
  spacing: number
  nodes: Record<string, [number, number, number]>
}

/** What the renderer tells the main process so the native menu can show check marks. */
export interface ViewState {
  sidebar: boolean
  bottom: boolean
  labels: boolean
  autoRotate: boolean
}

/** The API the preload script exposes on `window.pcapApi`. */
export interface PcapApi {
  openDialog(): Promise<string | null>
  loadPcap(path: string): Promise<CaptureResult>
  getPacketDetail(no: number): Promise<PacketDetail>
  pathForFile(file: File): string
  setCaptureLoaded(loaded: boolean): void
  setViewState(view: ViewState): void
  loadLayout(path: string, size: number): Promise<SavedLayout | null>
  saveLayout(path: string, size: number, layout: SavedLayout | null): void
  /** asks where to save, writes the file, returns its path (null when cancelled) */
  exportCsv(defaultName: string, content: string): Promise<string | null>
  onProgress(cb: (p: LoadProgress) => void): () => void
  onMenuAction(cb: (a: MenuAction) => void): () => void
}
