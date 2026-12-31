// CSV text for the packet table.

import type { PacketRecord } from '@shared/types'
import { direction, dstText, srcText } from './tableRows'

/**
 * One CSV cell. Text that starts with = + - @ (or a tab / carriage return) would be run as a formula when the
 * file is opened in Excel or Numbers, and packet text comes from the capture, so it gets a leading apostrophe.
 */
function cell(value: string | number, text = false): string {
  let s = String(value)
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** `node`: the selected node's index; when given, a Direction column (Out / In / Via) is added */
export function packetsToCsv(rows: PacketRecord[], node: number | null): string {
  const head = ['No.', 'Time (s)', 'Source', 'Destination', 'Protocol', 'Length']
  if (node !== null) head.push('Direction')
  head.push('Info', 'Status', 'Failure reason')

  const lines = [head.join(',')]
  for (const p of rows) {
    const cols = [
      cell(p.no),
      cell(p.rel.toFixed(6)),
      cell(srcText(p), true),
      cell(dstText(p), true),
      cell(p.protocol, true),
      cell(p.length)
    ]
    if (node !== null) cols.push(cell(direction(p, node)))
    cols.push(cell(p.info, true), cell(p.failed ? 'Failed' : 'OK'), cell(p.failReason ?? '', true))
    lines.push(cols.join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
