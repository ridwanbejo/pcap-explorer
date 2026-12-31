// What the packet table shows: which packets, in which order. Shared by the table itself and the CSV export,
// so an export always matches the rows on screen.

import type { CaptureResult, PacketRecord } from '@shared/types'
import type { SortKey, TableFilter } from './store'

export function endpoint(ip?: string, port?: number, mac?: string): string {
  if (!ip) return mac ?? '—'
  if (port === undefined) return ip
  return ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`
}

export const srcText = (p: PacketRecord) => endpoint(p.srcIp, p.srcPort, p.srcMac)
export const dstText = (p: PacketRecord) => endpoint(p.dstIp, p.dstPort, p.dstMac)

/** numeric-aware, so 192.168.1.2 sorts before 192.168.1.10 */
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function direction(p: PacketRecord, node: number): string {
  if (p.path[0] === node) return 'Out'
  if (p.path[p.path.length - 1] === node) return 'In'
  return 'Via'
}

function compareBy(key: SortKey, a: PacketRecord, b: PacketRecord): number {
  switch (key) {
    case 'time':
      return a.rel - b.rel
    case 'src':
      return collator.compare(srcText(a), srcText(b))
    case 'dst':
      return collator.compare(dstText(a), dstText(b))
    case 'protocol':
      return collator.compare(a.protocol, b.protocol)
    case 'length':
      return a.length - b.length
    case 'status':
      // failed packets group together, by reason
      return Number(a.failed) - Number(b.failed) || collator.compare(a.failReason ?? '', b.failReason ?? '')
    default:
      return a.no - b.no
  }
}

/** all packets, or only those flowing from / to / through the selected node */
export function scopeOf(capture: CaptureResult | null, selectedNode: number | null): PacketRecord[] {
  if (!capture) return []
  if (selectedNode === null) return capture.packets
  return capture.packets.filter((p) => p.path.includes(selectedNode))
}

export function isFiltering(f: TableFilter): boolean {
  return f.src !== '' || f.dst !== '' || f.protocol !== '' || f.status !== 'all'
}

export function filterAndSort(
  scope: PacketRecord[],
  filter: TableFilter,
  sort: { key: SortKey; dir: 'asc' | 'desc' }
): PacketRecord[] {
  const src = filter.src.trim().toLowerCase()
  const dst = filter.dst.trim().toLowerCase()
  let out = scope.filter(
    (p) =>
      (filter.protocol === '' || p.protocol === filter.protocol) &&
      (filter.status === 'all' || (filter.status === 'failed') === p.failed) &&
      (src === '' || srcText(p).toLowerCase().includes(src)) &&
      (dst === '' || dstText(p).toLowerCase().includes(dst))
  )
  if (sort.key !== 'no' || sort.dir !== 'asc') {
    const sign = sort.dir === 'asc' ? 1 : -1
    out = [...out].sort((a, b) => sign * compareBy(sort.key, a, b) || a.no - b.no)
  }
  return out
}
