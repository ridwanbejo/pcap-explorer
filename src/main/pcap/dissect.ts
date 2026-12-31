// Builds the layer-by-layer breakdown (Frame > Ethernet > IP > TCP ...) shown in the packet detail panel.
// Every field carries its byte range, so clicking a field highlights those bytes in the hex dump.
// This runs on demand for one packet; truncated packets simply produce fewer fields.

import type { DetailField, DetailLayer } from '../../shared/types.ts'
import { hex, ip4, ip6, mac } from './decode.ts'
import { parseDot11, parseRadiotap, reasonText, statusText, TYPE_NAMES } from './wifi.ts'

export interface DissectMeta {
  no: number
  time: number
  origLen: number
  capLen: number
  linkType: number
  /** protocol label and info string the decoder produced for the table */
  protocol: string
  info: string
}

const ETHER_TYPES: Record<number, string> = {
  0x0800: 'IPv4',
  0x0806: 'ARP',
  0x86dd: 'IPv6',
  0x8100: '802.1Q VLAN',
  0x88a8: '802.1ad VLAN',
  0x88cc: 'LLDP',
  0x888e: 'EAPOL'
}

const IP_PROTOS: Record<number, string> = {
  1: 'ICMP',
  2: 'IGMP',
  6: 'TCP',
  17: 'UDP',
  47: 'GRE',
  50: 'ESP',
  58: 'ICMPv6',
  89: 'OSPF',
  132: 'SCTP'
}

const ICMP4_TYPES: Record<number, string> = {
  0: 'Echo (ping) reply',
  3: 'Destination unreachable',
  4: 'Source quench',
  5: 'Redirect',
  8: 'Echo (ping) request',
  9: 'Router advertisement',
  10: 'Router solicitation',
  11: 'Time exceeded',
  12: 'Parameter problem'
}

const ICMP6_TYPES: Record<number, string> = {
  1: 'Destination unreachable',
  2: 'Packet too big',
  3: 'Time exceeded',
  4: 'Parameter problem',
  128: 'Echo request',
  129: 'Echo reply',
  133: 'Router solicitation',
  134: 'Router advertisement',
  135: 'Neighbor solicitation',
  136: 'Neighbor advertisement',
  137: 'Redirect'
}

function newLayer(name: string, summary: string, start: number, end: number): DetailLayer {
  return { name, summary, start, end, fields: [] }
}

function add(l: DetailLayer, label: string, value: string, start: number, end: number): void {
  const f: DetailField = { label, value, start, end }
  l.fields.push(f)
}

/** "2026-12-06 16:14:25.123456 UTC" */
function formatTime(t: number): string {
  const sec = Math.floor(t)
  const micro = Math.min(999999, Math.round((t - sec) * 1e6))
  const iso = new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ')
  return `${iso}.${String(micro).padStart(6, '0')} UTC`
}

function preview(d: Buffer, start: number, end: number, max = 64): string {
  let out = ''
  for (let i = start; i < Math.min(end, start + max); i++) {
    const c = d[i]
    out += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '.'
  }
  return end - start > max ? `${out}…` : out
}

export function dissect(d: Buffer, m: DissectMeta): DetailLayer[] {
  const layers: DetailLayer[] = []

  const frame = newLayer('Frame', `${m.no}: ${m.origLen} bytes on wire, ${m.capLen} bytes captured`, 0, d.length)
  add(frame, 'Frame number', String(m.no), 0, d.length)
  add(frame, 'Arrival time', formatTime(m.time), 0, d.length)
  add(frame, 'Captured length', `${m.capLen} bytes`, 0, d.length)
  add(frame, 'Length on wire', `${m.origLen} bytes`, 0, d.length)
  if (m.capLen < m.origLen) add(frame, 'Note', 'Packet was truncated when captured (snaplen)', 0, d.length)
  layers.push(frame)

  try {
    walk(d, m, layers)
  } catch {
    layers.push(newLayer('Truncated', 'The captured data ends before this header is complete', d.length, d.length))
  }
  return layers
}

// ------------------------------------------------------------------ link layer

function walk(d: Buffer, m: DissectMeta, layers: DetailLayer[]): void {
  switch (m.linkType) {
    case 1: {
      const eth = newLayer('Ethernet II', `${mac(d, 6)} → ${mac(d, 0)}`, 0, 14)
      layers.push(eth)
      add(eth, 'Destination', mac(d, 0), 0, 6)
      add(eth, 'Source', mac(d, 6), 6, 12)
      let type = d.readUInt16BE(12)
      let off = 14
      while (type === 0x8100 || type === 0x88a8) {
        add(eth, 'VLAN ID', String(d.readUInt16BE(off) & 0x0fff), off, off + 2)
        type = d.readUInt16BE(off + 2)
        off += 4
        eth.end = off
      }
      add(eth, 'Type', `0x${hex(type, 4)} (${ETHER_TYPES[type] ?? 'unknown'})`, off - 2, off)
      network(d, m, layers, type, off)
      return
    }
    case 113: {
      const l = newLayer('Linux cooked capture', 'SLL', 0, 16)
      layers.push(l)
      const addrLen = d.readUInt16BE(4)
      add(l, 'Packet type', String(d.readUInt16BE(0)), 0, 2)
      add(l, 'Link-layer address type', String(d.readUInt16BE(2)), 2, 4)
      add(l, 'Address length', String(addrLen), 4, 6)
      if (addrLen === 6) add(l, 'Source', mac(d, 6), 6, 12)
      const type = d.readUInt16BE(14)
      add(l, 'Protocol', `0x${hex(type, 4)} (${ETHER_TYPES[type] ?? 'unknown'})`, 14, 16)
      network(d, m, layers, type, 16)
      return
    }
    case 276: {
      const l = newLayer('Linux cooked capture v2', 'SLL2', 0, 20)
      layers.push(l)
      const type = d.readUInt16BE(0)
      add(l, 'Protocol', `0x${hex(type, 4)} (${ETHER_TYPES[type] ?? 'unknown'})`, 0, 2)
      add(l, 'Interface index', String(d.readUInt32BE(4)), 4, 8)
      add(l, 'Packet type', String(d[10]), 10, 11)
      if (d[11] === 6) add(l, 'Source', mac(d, 12), 12, 18)
      network(d, m, layers, type, 20)
      return
    }
    case 0: {
      const l = newLayer('BSD loopback', 'Null / loopback header', 0, 4)
      layers.push(l)
      const family = d.readUInt32LE(0)
      add(l, 'Address family', String(family), 0, 4)
      network(d, m, layers, family === 2 ? 0x0800 : 0x86dd, 4)
      return
    }
    case 101:
    case 228:
    case 229:
      network(d, m, layers, d[0] >> 4 === 6 ? 0x86dd : 0x0800, 0)
      return
    case 105:
    case 127:
      wifi(d, m, layers)
      return
    default:
      layers.push(newLayer(`Link type ${m.linkType}`, 'Not decoded by this version', 0, d.length))
  }
}

// ------------------------------------------------------------------ Wi-Fi

function wifi(d: Buffer, m: DissectMeta, layers: DetailLayer[]): void {
  let start = 0
  let fcs = false
  if (m.linkType === 127) {
    const rt = parseRadiotap(d)
    const l = newLayer('Radiotap', `${rt.len}-byte radio header`, 0, rt.len)
    layers.push(l)
    add(l, 'Version', String(rt.version), 0, 1)
    add(l, 'Header length', `${rt.len} bytes`, 2, 4)
    add(l, 'Present fields', `0x${hex(rt.present, 8)}`, 4, 8)
    if (rt.fcs) add(l, 'Frame check sequence', 'Included at the end of the frame (4 bytes)', 0, rt.len)
    start = rt.len
    fcs = rt.fcs
  }
  const end = d.length - (fcs ? 4 : 0)
  const f = parseDot11(d, start, end)

  const l = newLayer('IEEE 802.11', f.name, start, f.bodyStart)
  layers.push(l)
  add(l, 'Type / subtype', `${TYPE_NAMES[f.type]} (${f.type}), subtype ${f.subtype}: ${f.name}`, start, start + 1)
  const flagNames = [
    f.toDS && 'to distribution system',
    f.fromDS && 'from distribution system',
    f.flags & 0x04 && 'more fragments',
    f.retry && 'retry',
    f.flags & 0x10 && 'power management',
    f.flags & 0x20 && 'more data',
    f.protectedFrame && 'protected (encrypted)',
    f.flags & 0x80 && 'order'
  ].filter(Boolean)
  add(l, 'Flags', `0x${hex(f.flags, 2)}${flagNames.length ? ` (${flagNames.join(', ')})` : ''}`, start + 1, start + 2)
  add(l, 'Duration', `${f.duration} µs`, start + 2, start + 4)

  // what each address means depends on the frame type and the to / from distribution-system flags
  const roles: string[] =
    f.type === 1
      ? ['Receiver', 'Transmitter']
      : f.type === 0
        ? ['Destination (receiver)', 'Source (transmitter)', 'BSSID (access point)']
        : f.toDS && f.fromDS
          ? ['Receiver', 'Transmitter', 'Destination', 'Source']
          : f.toDS
            ? ['BSSID (access point, receiver)', 'Source (transmitter)', 'Destination']
            : f.fromDS
              ? ['Destination (receiver)', 'BSSID (access point, transmitter)', 'Source']
              : ['Destination (receiver)', 'Source (transmitter)', 'BSSID']
  ;[f.addr1, f.addr2, f.addr3].forEach((a, i) => {
    if (a) add(l, roles[i], a, start + 4 + i * 6, start + 10 + i * 6)
  })
  if (f.seq !== undefined) add(l, 'Sequence number', String(f.seq), start + 22, start + 24)
  if (f.addr4) add(l, roles[3], f.addr4, start + 24, start + 30)
  if (f.qosOff !== undefined) add(l, 'QoS control', `0x${hex(d.readUInt16LE(f.qosOff), 4)}`, f.qosOff, f.qosOff + 2)

  if (f.type === 0) {
    const w = newLayer('IEEE 802.11 wireless management', f.name, f.bodyStart, end)
    layers.push(w)
    if (f.ssid !== undefined && f.ssidRange) {
      add(w, 'SSID', f.ssid === '' ? '(empty: hidden network or any network)' : f.ssid, f.ssidRange[0], f.ssidRange[1])
    }
    if (f.authSeq !== undefined) add(w, 'Authentication sequence', String(f.authSeq), f.bodyStart + 2, f.bodyStart + 4)
    if (f.status !== undefined && f.statusOff !== undefined) {
      add(w, 'Status', statusText(f.status), f.statusOff, f.statusOff + 2)
    }
    if (f.reason !== undefined && f.reasonOff !== undefined) {
      add(w, 'Reason', reasonText(f.reason), f.reasonOff, f.reasonOff + 2)
    }
    return
  }
  if (f.type !== 2 || f.noData) return

  if (f.protectedFrame) {
    const e = newLayer('Encrypted payload', 'WEP / WPA / WPA2 / WPA3: cannot be read without the key', f.bodyStart, end)
    layers.push(e)
    add(e, 'Size', `${Math.max(0, end - f.bodyStart)} bytes`, f.bodyStart, end)
    add(e, 'Note', 'Decrypt the capture in Wireshark first (Preferences > Protocols > IEEE 802.11) to see the IP traffic', f.bodyStart, end)
    return
  }

  const p = f.bodyStart
  if (p + 8 <= end && d[p] === 0xaa && d[p + 1] === 0xaa && d[p + 2] === 0x03) {
    const llc = newLayer('Logical-Link Control', 'SNAP', p, p + 8)
    layers.push(llc)
    add(llc, 'DSAP / SSAP', `0x${hex(d[p], 2)} / 0x${hex(d[p + 1], 2)}`, p, p + 2)
    add(llc, 'Control', `0x${hex(d[p + 2], 2)}`, p + 2, p + 3)
    add(llc, 'Organization code', `${hex(d[p + 3], 2)}:${hex(d[p + 4], 2)}:${hex(d[p + 5], 2)}`, p + 3, p + 6)
    const type = d.readUInt16BE(p + 6)
    add(llc, 'Type', `0x${hex(type, 4)} (${ETHER_TYPES[type] ?? 'unknown'})`, p + 6, p + 8)
    network(d, m, layers, type, p + 8)
  } else {
    payload(d, layers, 'LLC', `LLC frame (${Math.max(0, end - p)} bytes)`, p, end)
  }
}

// ------------------------------------------------------------------ network layer

function network(d: Buffer, m: DissectMeta, layers: DetailLayer[], type: number, off: number): void {
  if (type === 0x0800) return ipv4(d, m, layers, off)
  if (type === 0x86dd) return ipv6(d, m, layers, off)
  if (type === 0x0806) return arp(d, layers, off)
  payload(d, layers, m.protocol, m.info, off, d.length)
}

function arp(d: Buffer, layers: DetailLayer[], off: number): void {
  const op = d.readUInt16BE(off + 6)
  const l = newLayer('Address Resolution Protocol', op === 1 ? 'request' : op === 2 ? 'reply' : `opcode ${op}`, off, off + 28)
  layers.push(l)
  add(l, 'Hardware type', String(d.readUInt16BE(off)), off, off + 2)
  add(l, 'Protocol type', `0x${hex(d.readUInt16BE(off + 2), 4)}`, off + 2, off + 4)
  add(l, 'Hardware / protocol size', `${d[off + 4]} / ${d[off + 5]}`, off + 4, off + 6)
  add(l, 'Opcode', `${op} (${op === 1 ? 'request' : op === 2 ? 'reply' : 'other'})`, off + 6, off + 8)
  add(l, 'Sender MAC', mac(d, off + 8), off + 8, off + 14)
  add(l, 'Sender IP', ip4(d, off + 14), off + 14, off + 18)
  add(l, 'Target MAC', mac(d, off + 18), off + 18, off + 24)
  add(l, 'Target IP', ip4(d, off + 24), off + 24, off + 28)
}

function ipv4(d: Buffer, m: DissectMeta, layers: DetailLayer[], off: number): void {
  const ihl = (d[off] & 0x0f) * 4
  const total = d.readUInt16BE(off + 2)
  const proto = d[off + 9]
  const ff = d.readUInt16BE(off + 6)
  const l = newLayer('Internet Protocol Version 4', `${ip4(d, off + 12)} → ${ip4(d, off + 16)}`, off, off + ihl)
  layers.push(l)
  add(l, 'Version', String(d[off] >> 4), off, off + 1)
  add(l, 'Header length', `${ihl} bytes`, off, off + 1)
  add(l, 'DSCP / ECN', `0x${hex(d[off + 1], 2)}`, off + 1, off + 2)
  add(l, 'Total length', `${total}`, off + 2, off + 4)
  const id = d.readUInt16BE(off + 4)
  add(l, 'Identification', `0x${hex(id, 4)} (${id})`, off + 4, off + 6)
  const flags = [ff & 0x4000 ? "Don't fragment" : '', ff & 0x2000 ? 'More fragments' : ''].filter(Boolean)
  add(l, 'Flags / fragment offset', `${flags.join(', ') || 'none'}; offset ${(ff & 0x1fff) * 8}`, off + 6, off + 8)
  add(l, 'Time to live', String(d[off + 8]), off + 8, off + 9)
  add(l, 'Protocol', `${proto} (${IP_PROTOS[proto] ?? 'unknown'})`, off + 9, off + 10)
  add(l, 'Header checksum', `0x${hex(d.readUInt16BE(off + 10), 4)}`, off + 10, off + 12)
  add(l, 'Source', ip4(d, off + 12), off + 12, off + 16)
  add(l, 'Destination', ip4(d, off + 16), off + 16, off + 20)
  if (ihl > 20) add(l, 'Options', `${ihl - 20} bytes`, off + 20, off + ihl)

  const start = off + ihl
  const end = total > 0 ? Math.min(d.length, off + total) : d.length
  if ((ff & 0x1fff) > 0) {
    payload(d, layers, 'Fragment', `Fragment of IP protocol ${proto}`, start, end)
    return
  }
  transport(d, m, layers, proto, start, end)
}

function ipv6(d: Buffer, m: DissectMeta, layers: DetailLayer[], off: number): void {
  const l = newLayer('Internet Protocol Version 6', `${ip6(d, off + 8)} → ${ip6(d, off + 24)}`, off, off + 40)
  layers.push(l)
  const payloadLen = d.readUInt16BE(off + 4)
  let next = d[off + 6]
  add(l, 'Version / traffic class / flow label', `0x${hex(d.readUInt32BE(off), 8)}`, off, off + 4)
  add(l, 'Payload length', String(payloadLen), off + 4, off + 6)
  add(l, 'Next header', `${next} (${IP_PROTOS[next] ?? 'unknown'})`, off + 6, off + 7)
  add(l, 'Hop limit', String(d[off + 7]), off + 7, off + 8)
  add(l, 'Source', ip6(d, off + 8), off + 8, off + 24)
  add(l, 'Destination', ip6(d, off + 24), off + 24, off + 40)

  let p = off + 40
  for (let guard = 0; guard < 8; guard++) {
    if (next === 0 || next === 43 || next === 60) {
      const len = (d[p + 1] + 1) * 8
      next = d[p]
      p += len
    } else if (next === 44) {
      next = d[p]
      p += 8
    } else break
  }
  const end = Math.min(d.length, off + 40 + payloadLen)
  transport(d, m, layers, next, Math.min(p, d.length), end)
}

// ------------------------------------------------------------------ transport layer

function transport(d: Buffer, m: DissectMeta, layers: DetailLayer[], proto: number, s: number, end: number): void {
  if (proto === 1) return icmp(d, m, layers, s, end, false)
  if (proto === 58) return icmp(d, m, layers, s, end, true)
  if (proto === 6) return tcp(d, m, layers, s, end)
  if (proto === 17) return udp(d, m, layers, s, end)
  payload(d, layers, m.protocol, m.info, s, end)
}

function icmp(d: Buffer, m: DissectMeta, layers: DetailLayer[], s: number, end: number, v6: boolean): void {
  const type = d[s]
  const code = d[s + 1]
  const names = v6 ? ICMP6_TYPES : ICMP4_TYPES
  const l = newLayer(v6 ? 'Internet Control Message Protocol v6' : 'Internet Control Message Protocol', m.info, s, Math.min(end, s + 8))
  layers.push(l)
  add(l, 'Type', `${type} (${names[type] ?? 'other'})`, s, s + 1)
  add(l, 'Code', String(code), s + 1, s + 2)
  add(l, 'Checksum', `0x${hex(d.readUInt16BE(s + 2), 4)}`, s + 2, s + 4)
  const isEcho = v6 ? type === 128 || type === 129 : type === 0 || type === 8
  if (isEcho) {
    const id = d.readUInt16BE(s + 4)
    add(l, 'Identifier', `0x${hex(id, 4)} (${id})`, s + 4, s + 6)
    add(l, 'Sequence number', String(d.readUInt16BE(s + 6)), s + 6, s + 8)
  } else {
    add(l, 'Rest of header', `0x${hex(d.readUInt32BE(s + 4), 8)}`, s + 4, s + 8)
  }
  if (end > s + 8) payload(d, layers, 'Data', `${end - (s + 8)} bytes`, s + 8, end)
}

function tcp(d: Buffer, m: DissectMeta, layers: DetailLayer[], s: number, end: number): void {
  const sp = d.readUInt16BE(s)
  const dp = d.readUInt16BE(s + 2)
  const dataOff = (d[s + 12] >> 4) * 4
  const flags = d[s + 13]
  const l = newLayer('Transmission Control Protocol', `${sp} → ${dp}`, s, Math.min(d.length, s + dataOff))
  layers.push(l)
  add(l, 'Source port', String(sp), s, s + 2)
  add(l, 'Destination port', String(dp), s + 2, s + 4)
  add(l, 'Sequence number', String(d.readUInt32BE(s + 4)), s + 4, s + 8)
  add(l, 'Acknowledgment number', String(d.readUInt32BE(s + 8)), s + 8, s + 12)
  add(l, 'Header length', `${dataOff} bytes`, s + 12, s + 13)
  const names: string[] = []
  if (flags & 0x02) names.push('SYN')
  if (flags & 0x01) names.push('FIN')
  if (flags & 0x04) names.push('RST')
  if (flags & 0x08) names.push('PSH')
  if (flags & 0x10) names.push('ACK')
  if (flags & 0x20) names.push('URG')
  add(l, 'Flags', `0x${hex(flags, 2)} (${names.join(', ') || 'none'})`, s + 13, s + 14)
  add(l, 'Window', String(d.readUInt16BE(s + 14)), s + 14, s + 16)
  add(l, 'Checksum', `0x${hex(d.readUInt16BE(s + 16), 4)}`, s + 16, s + 18)
  add(l, 'Urgent pointer', String(d.readUInt16BE(s + 18)), s + 18, s + 20)
  if (dataOff > 20) add(l, 'Options', `${dataOff - 20} bytes`, s + 20, s + dataOff)
  if (end > s + dataOff) payload(d, layers, m.protocol === 'TCP' ? 'Data' : m.protocol, m.info, s + dataOff, end)
}

function udp(d: Buffer, m: DissectMeta, layers: DetailLayer[], s: number, end: number): void {
  const sp = d.readUInt16BE(s)
  const dp = d.readUInt16BE(s + 2)
  const l = newLayer('User Datagram Protocol', `${sp} → ${dp}`, s, s + 8)
  layers.push(l)
  add(l, 'Source port', String(sp), s, s + 2)
  add(l, 'Destination port', String(dp), s + 2, s + 4)
  add(l, 'Length', String(d.readUInt16BE(s + 4)), s + 4, s + 6)
  add(l, 'Checksum', `0x${hex(d.readUInt16BE(s + 6), 4)}`, s + 6, s + 8)
  if (end <= s + 8) return
  if (m.protocol === 'DNS' || m.protocol === 'mDNS' || m.protocol === 'LLMNR') dns(d, m, layers, s + 8, end)
  else payload(d, layers, m.protocol === 'UDP' ? 'Data' : m.protocol, m.info, s + 8, end)
}

function dns(d: Buffer, m: DissectMeta, layers: DetailLayer[], s: number, end: number): void {
  const l = newLayer(`Domain Name System (${m.protocol})`, m.info, s, end)
  layers.push(l)
  const flags = d.readUInt16BE(s + 2)
  const rcodes = ['No error', 'Format error', 'Server failure', 'No such name (NXDOMAIN)', 'Not implemented', 'Refused']
  add(l, 'Transaction ID', `0x${hex(d.readUInt16BE(s), 4)}`, s, s + 2)
  add(
    l,
    'Flags',
    `0x${hex(flags, 4)} (${flags & 0x8000 ? 'response' : 'query'}, opcode ${(flags >> 11) & 0xf}, ${rcodes[flags & 0xf] ?? `rcode ${flags & 0xf}`})`,
    s + 2,
    s + 4
  )
  add(l, 'Questions', String(d.readUInt16BE(s + 4)), s + 4, s + 6)
  add(l, 'Answer records', String(d.readUInt16BE(s + 6)), s + 6, s + 8)
  add(l, 'Authority records', String(d.readUInt16BE(s + 8)), s + 8, s + 10)
  add(l, 'Additional records', String(d.readUInt16BE(s + 10)), s + 10, s + 12)
  if (d.readUInt16BE(s + 4) > 0) {
    try {
      let o = s + 12
      const labels: string[] = []
      for (;;) {
        const len = d[o]
        if (len === undefined) throw new RangeError('short name')
        if (len === 0) {
          o++
          break
        }
        if ((len & 0xc0) === 0xc0) {
          o += 2
          break
        }
        labels.push(d.toString('latin1', o + 1, o + 1 + len))
        o += 1 + len
      }
      add(l, 'Query name', labels.join('.') || '<Root>', s + 12, o)
      add(l, 'Query type / class', `${d.readUInt16BE(o)} / ${d.readUInt16BE(o + 2)}`, o, o + 4)
    } catch {
      /* malformed question: keep the header fields */
    }
  }
}

// ------------------------------------------------------------------ payload

function payload(d: Buffer, layers: DetailLayer[], name: string, summary: string, s: number, end: number): void {
  const stop = Math.min(end, d.length)
  if (stop <= s) return
  const l = newLayer(name, summary, s, stop)
  layers.push(l)
  add(l, 'Length', `${stop - s} bytes`, s, stop)
  add(l, 'Preview', preview(d, s, stop), s, Math.min(stop, s + 64))
}
