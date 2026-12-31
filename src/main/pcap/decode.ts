// Decodes one raw packet (L2 -> L4, plus a few cheap application hints) into a PacketRecord draft.
// Anything malformed is caught and reported as such; one bad packet never aborts the load.

import type { PacketRecord } from '../../shared/types.ts'
import type { RawPacket } from './reader.ts'
import {
  dot11Failure,
  dot11Info,
  LINKTYPE_IEEE802_11,
  LINKTYPE_IEEE802_11_RADIOTAP,
  parseDot11,
  parseRadiotap
} from './wifi.ts'

export type Draft = Omit<PacketRecord, 'no' | 'rel' | 'path' | 'edgePath'>

/** Extra facts the analysis step needs (not sent to the renderer). */
export interface Aux {
  echo?: { req: boolean; id: number; seq: number }
  syn?: boolean
  synAck?: boolean
  rst?: boolean
  /** set for 802.11 (Wi-Fi) frames */
  wifi?: {
    kind: 'mgmt' | 'ctrl' | 'data'
    /** the access point's address, when the frame carries one */
    bssid?: string
    /** the station (client) end of the conversation, when there is one */
    sta?: string
    ssid?: string
  }
}

export interface Decoded {
  rec: Draft
  aux: Aux
  /** where this packet lives in the file (used for the on-demand detail view) */
  raw: RawPacket
}

export const hex = (n: number, w: number) => n.toString(16).padStart(w, '0')

export function mac(d: Buffer, o: number): string {
  if (o + 6 > d.length) throw new RangeError('short mac')
  const parts: string[] = []
  for (let i = 0; i < 6; i++) parts.push(hex(d[o + i], 2))
  return parts.join(':')
}

export function ip4(d: Buffer, o: number): string {
  if (o + 4 > d.length) throw new RangeError('short ipv4')
  return `${d[o]}.${d[o + 1]}.${d[o + 2]}.${d[o + 3]}`
}

export function ip6(d: Buffer, o: number): string {
  if (o + 16 > d.length) throw new RangeError('short ipv6')
  const g: number[] = []
  for (let i = 0; i < 8; i++) g.push(d.readUInt16BE(o + i * 2))
  // find the longest run of zero groups (length >= 2) to compress with "::"
  let bestStart = -1
  let bestLen = 0
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < 8 && g[j] === 0) j++
    if (j - i > bestLen) {
      bestStart = i
      bestLen = j - i
    }
    i = j
  }
  if (bestLen < 2) return g.map((x) => x.toString(16)).join(':')
  const head = g.slice(0, bestStart).map((x) => x.toString(16)).join(':')
  const tail = g.slice(bestStart + bestLen).map((x) => x.toString(16)).join(':')
  return `${head}::${tail}`
}

export function decodePacket(raw: RawPacket): Decoded {
  return { ...decodeInner(raw), raw }
}

function decodeInner(raw: RawPacket): Pick<Decoded, 'rec' | 'aux'> {
  const d = raw.data
  const rec: Draft = {
    time: raw.time,
    length: raw.origLen || raw.capLen,
    protocol: 'Unknown',
    info: '',
    failed: false
  }
  const aux: Aux = {}

  try {
    let etherType = -1
    let off = 0

    switch (raw.linkType) {
      case 1: {
        // Ethernet
        rec.dstMac = mac(d, 0)
        rec.srcMac = mac(d, 6)
        etherType = d.readUInt16BE(12)
        off = 14
        while (etherType === 0x8100 || etherType === 0x88a8) {
          etherType = d.readUInt16BE(off + 2)
          off += 4
        }
        break
      }
      case 113: {
        // Linux cooked capture (SLL)
        const addrLen = d.readUInt16BE(4)
        if (addrLen === 6) rec.srcMac = mac(d, 6)
        etherType = d.readUInt16BE(14)
        off = 16
        break
      }
      case 276: {
        // Linux cooked capture v2 (SLL2)
        etherType = d.readUInt16BE(0)
        const addrLen = d[11]
        if (addrLen === 6) rec.srcMac = mac(d, 12)
        off = 20
        break
      }
      case 0: {
        // BSD loopback / null
        const family = d.readUInt32LE(0)
        etherType = family === 2 ? 0x0800 : 0x86dd
        off = 4
        break
      }
      case 101:
      case 228:
      case 229: {
        // raw IP
        etherType = d[0] >> 4 === 6 ? 0x86dd : 0x0800
        off = 0
        break
      }
      case LINKTYPE_IEEE802_11:
      case LINKTYPE_IEEE802_11_RADIOTAP: {
        // Wi-Fi: monitor-mode captures put a Radiotap header (link type 127) in front of the 802.11 frame
        const rt = raw.linkType === LINKTYPE_IEEE802_11_RADIOTAP ? parseRadiotap(d) : null
        const next = decodeDot11(d, rt ? rt.len : 0, d.length - (rt?.fcs ? 4 : 0), rec, aux)
        if (!next) return { rec, aux } // management / control / encrypted frame: fully described already
        etherType = next.etherType
        off = next.off
        break
      }
      default:
        rec.protocol = `Link ${raw.linkType}`
        rec.info = `Unsupported link type ${raw.linkType}`
        return { rec, aux }
    }

    if (etherType === 0x0800) decodeIPv4(d, off, rec, aux)
    else if (etherType === 0x86dd) decodeIPv6(d, off, rec, aux)
    else if (etherType === 0x0806) decodeArp(d, off, rec)
    else {
      const names: Record<number, string> = {
        0x88cc: 'LLDP',
        0x888e: 'EAPOL',
        0x8863: 'PPPoE',
        0x8864: 'PPPoE',
        0x88a4: 'EtherCAT',
        0x8100: 'VLAN'
      }
      rec.protocol = names[etherType] ?? `0x${hex(etherType, 4)}`
      rec.info = `EtherType 0x${hex(etherType, 4)} (${d.length - off} bytes)`
    }
  } catch {
    rec.protocol = rec.protocol === 'Unknown' ? 'Malformed' : rec.protocol
    rec.info = rec.info ? `${rec.info} [truncated]` : 'Malformed or truncated packet'
  }

  if (!rec.info) rec.info = `${rec.protocol} (${d.length} bytes)`
  return { rec, aux }
}

// ---------------------------------------------------------------- Wi-Fi

/**
 * Describes an 802.11 frame. Returns where the IP / ARP packet starts when the frame carries a readable one,
 * and null when the frame is fully described here (beacons, acknowledgements, encrypted data ...).
 */
function decodeDot11(
  d: Buffer,
  start: number,
  end: number,
  rec: Draft,
  aux: Aux
): { etherType: number; off: number } | null {
  const f = parseDot11(d, start, end)
  rec.protocol = '802.11'
  rec.srcMac = f.src
  rec.dstMac = f.dst
  rec.info = dot11Info(f)
  aux.wifi = {
    kind: f.type === 0 ? 'mgmt' : f.type === 1 ? 'ctrl' : 'data',
    bssid: f.bssid,
    sta: f.sta,
    ssid: f.ssid
  }
  const failure = dot11Failure(f)
  if (failure) {
    rec.failed = true
    rec.failReason = failure
  }

  if (f.type !== 2 || f.noData) return null
  if (f.protectedFrame) {
    // WEP / WPA / WPA2 / WPA3: the payload is encrypted, so there is no IP address to read
    rec.info = `Encrypted data (${Math.max(0, f.end - f.bodyStart)} bytes)${f.retry ? ' [retry]' : ''}`
    return null
  }
  const p = f.bodyStart
  if (p + 8 <= end && d[p] === 0xaa && d[p + 1] === 0xaa && d[p + 2] === 0x03) {
    return { etherType: d.readUInt16BE(p + 6), off: p + 8 } // LLC + SNAP header, then the usual EtherType
  }
  rec.protocol = 'LLC'
  rec.info = `LLC frame (${Math.max(0, end - p)} bytes)`
  return null
}

// ---------------------------------------------------------------- ARP

function decodeArp(d: Buffer, off: number, rec: Draft): void {
  rec.protocol = 'ARP'
  const op = d.readUInt16BE(off + 6)
  const sha = mac(d, off + 8)
  const spa = ip4(d, off + 14)
  const tpa = ip4(d, off + 24)
  if (spa !== '0.0.0.0') rec.srcIp = spa
  if (op === 1) {
    rec.info = `Who has ${tpa}? Tell ${spa}`
  } else if (op === 2) {
    rec.info = `${spa} is at ${sha}`
    if (tpa !== '0.0.0.0') rec.dstIp = tpa
  } else {
    rec.info = `ARP opcode ${op}`
  }
}

// ---------------------------------------------------------------- IP

function decodeIPv4(d: Buffer, off: number, rec: Draft, aux: Aux): void {
  const ihl = (d[off] & 0x0f) * 4
  if (ihl < 20) throw new RangeError('bad IHL')
  const totalLen = d.readUInt16BE(off + 2)
  const frag = d.readUInt16BE(off + 6)
  rec.ttl = d[off + 8]
  const proto = d[off + 9]
  rec.srcIp = ip4(d, off + 12)
  rec.dstIp = ip4(d, off + 16)
  const end = totalLen > 0 ? Math.min(d.length, off + totalLen) : d.length
  const start = off + ihl
  const l4 = d.subarray(start, Math.max(start, end))
  if ((frag & 0x1fff) > 0) {
    rec.protocol = 'IPv4'
    rec.info = `Fragment of IP protocol ${proto} (offset ${(frag & 0x1fff) * 8})`
    return
  }
  decodeL4(proto, l4, rec, aux, false)
}

function decodeIPv6(d: Buffer, off: number, rec: Draft, aux: Aux): void {
  rec.ttl = d[off + 7]
  let next = d[off + 6]
  rec.srcIp = ip6(d, off + 8)
  rec.dstIp = ip6(d, off + 24)
  let p = off + 40
  // skip common extension headers
  for (let guard = 0; guard < 8; guard++) {
    if (next === 0 || next === 43 || next === 60) {
      const hdrLen = (d[p + 1] + 1) * 8
      next = d[p]
      p += hdrLen
    } else if (next === 44) {
      next = d[p]
      p += 8
    } else break
  }
  decodeL4(next, d.subarray(Math.min(p, d.length)), rec, aux, true)
}

function decodeL4(proto: number, l4: Buffer, rec: Draft, aux: Aux, v6: boolean): void {
  if (proto === 1 && !v6) decodeIcmp(l4, rec, aux, false)
  else if (proto === 58) decodeIcmp(l4, rec, aux, true)
  else if (proto === 6) decodeTcp(l4, rec, aux)
  else if (proto === 17) decodeUdp(l4, rec)
  else if (proto === 2) {
    rec.protocol = 'IGMP'
    rec.info = 'Internet Group Management Protocol'
  } else {
    const names: Record<number, string> = { 47: 'GRE', 50: 'ESP', 51: 'AH', 89: 'OSPF', 112: 'VRRP', 132: 'SCTP' }
    rec.protocol = names[proto] ?? `IP/${proto}`
    rec.info = `IP protocol ${proto} (${l4.length} bytes)`
  }
}

// ---------------------------------------------------------------- ICMP

const ICMP4_UNREACH: Record<number, string> = {
  0: 'network unreachable',
  1: 'host unreachable',
  2: 'protocol unreachable',
  3: 'port unreachable',
  4: 'fragmentation needed',
  5: 'source route failed',
  9: 'network administratively prohibited',
  10: 'host administratively prohibited',
  13: 'communication administratively prohibited'
}

const ICMP6_NAMES: Record<number, string> = {
  130: 'Multicast Listener Query',
  131: 'Multicast Listener Report',
  132: 'Multicast Listener Done',
  133: 'Router Solicitation',
  134: 'Router Advertisement',
  135: 'Neighbor Solicitation',
  136: 'Neighbor Advertisement',
  137: 'Redirect',
  143: 'Multicast Listener Report v2'
}

function decodeIcmp(l4: Buffer, rec: Draft, aux: Aux, v6: boolean): void {
  rec.protocol = v6 ? 'ICMPv6' : 'ICMP'
  const type = l4[0]
  const code = l4[1]
  if (type === undefined) throw new RangeError('short icmp')

  const isReq = v6 ? type === 128 : type === 8
  const isRep = v6 ? type === 129 : type === 0
  if (isReq || isRep) {
    const id = l4.readUInt16BE(4)
    const seq = l4.readUInt16BE(6)
    aux.echo = { req: isReq, id, seq }
    rec.info = `Echo (ping) ${isReq ? 'request' : 'reply'}  id=0x${hex(id, 4)}, seq=${seq}, ttl=${rec.ttl ?? '?'}`
    return
  }

  if (!v6) {
    if (type === 3) {
      rec.info = `Destination unreachable (${ICMP4_UNREACH[code] ?? `code ${code}`})`
      fail(rec, `Destination unreachable: ${ICMP4_UNREACH[code] ?? `code ${code}`}`)
    } else if (type === 11) {
      const why = code === 0 ? 'TTL exceeded in transit' : 'fragment reassembly time exceeded'
      rec.info = `Time-to-live exceeded (${why})`
      fail(rec, why)
    } else if (type === 12) {
      rec.info = 'Parameter problem'
      fail(rec, 'ICMP parameter problem')
    } else if (type === 4) {
      rec.info = 'Source quench'
      fail(rec, 'ICMP source quench (congestion)')
    } else if (type === 5) {
      rec.info = `Redirect (code ${code})`
    } else {
      rec.info = `ICMP type ${type}, code ${code}`
    }
    return
  }

  // ICMPv6
  if (type === 1) {
    rec.info = `Destination unreachable (code ${code})`
    fail(rec, 'ICMPv6 destination unreachable')
  } else if (type === 2) {
    rec.info = 'Packet too big'
    fail(rec, 'ICMPv6 packet too big')
  } else if (type === 3) {
    rec.info = 'Time exceeded'
    fail(rec, 'ICMPv6 time exceeded')
  } else if (type === 4) {
    rec.info = 'Parameter problem'
    fail(rec, 'ICMPv6 parameter problem')
  } else {
    rec.info = ICMP6_NAMES[type] ?? `ICMPv6 type ${type}, code ${code}`
  }
}

function fail(rec: Draft, reason: string): void {
  rec.failed = true
  rec.failReason = reason
}

// ---------------------------------------------------------------- TCP / UDP

function decodeTcp(l4: Buffer, rec: Draft, aux: Aux): void {
  rec.protocol = 'TCP'
  const sp = l4.readUInt16BE(0)
  const dp = l4.readUInt16BE(2)
  const seq = l4.readUInt32BE(4)
  const ack = l4.readUInt32BE(8)
  const dataOff = (l4[12] >> 4) * 4
  const flags = l4[13]
  const win = l4.readUInt16BE(14)
  const payload = l4.subarray(Math.min(Math.max(dataOff, 20), l4.length))
  rec.srcPort = sp
  rec.dstPort = dp

  const names: string[] = []
  if (flags & 0x02) names.push('SYN')
  if (flags & 0x01) names.push('FIN')
  if (flags & 0x04) names.push('RST')
  if (flags & 0x08) names.push('PSH')
  if (flags & 0x10) names.push('ACK')
  if (flags & 0x20) names.push('URG')

  aux.syn = (flags & 0x12) === 0x02
  aux.synAck = (flags & 0x12) === 0x12
  aux.rst = (flags & 0x04) !== 0

  rec.info = `${sp} → ${dp} [${names.join(', ')}] Seq=${seq} Ack=${ack} Win=${win} Len=${payload.length}`

  if (aux.rst) fail(rec, 'TCP connection reset (RST)')

  if (payload.length > 0) {
    if (payload[0] >= 0x14 && payload[0] <= 0x17 && payload[1] === 3) {
      rec.protocol = 'TLS'
    } else {
      const head = payload.toString('latin1', 0, Math.min(payload.length, 12))
      if (/^(GET |POST |PUT |HEAD |DELETE |OPTIONS |PATCH |HTTP\/)/.test(head)) {
        rec.protocol = 'HTTP'
        const line = payload.toString('latin1', 0, Math.min(payload.length, 120)).split('\r\n')[0]
        rec.info = line
      } else if (head.startsWith('SSH-')) {
        rec.protocol = 'SSH'
      }
    }
  }
  if (rec.protocol === 'TCP' && (sp === 53 || dp === 53)) rec.protocol = 'DNS'
}

const UDP_NAMES: Record<number, string> = {
  67: 'DHCP',
  68: 'DHCP',
  123: 'NTP',
  1900: 'SSDP',
  137: 'NBNS',
  138: 'NBDGM'
}

function decodeUdp(l4: Buffer, rec: Draft): void {
  rec.protocol = 'UDP'
  const sp = l4.readUInt16BE(0)
  const dp = l4.readUInt16BE(2)
  const len = l4.readUInt16BE(4)
  rec.srcPort = sp
  rec.dstPort = dp
  rec.info = `${sp} → ${dp} Len=${Math.max(0, len - 8)}`
  const payload = l4.subarray(8)

  if (sp === 53 || dp === 53) decodeDns(payload, rec, true, 'DNS')
  else if (sp === 5353 || dp === 5353) decodeDns(payload, rec, false, 'mDNS')
  else if (sp === 5355 || dp === 5355) decodeDns(payload, rec, false, 'LLMNR')
  else {
    const name = UDP_NAMES[sp] ?? UDP_NAMES[dp]
    if (name) rec.protocol = name
  }
}

const DNS_TYPES: Record<number, string> = {
  1: 'A',
  2: 'NS',
  5: 'CNAME',
  6: 'SOA',
  12: 'PTR',
  15: 'MX',
  16: 'TXT',
  28: 'AAAA',
  33: 'SRV',
  65: 'HTTPS',
  255: 'ANY'
}

const DNS_RCODES: Record<number, string> = {
  1: 'Format error',
  2: 'Server failure (SERVFAIL)',
  3: 'No such name (NXDOMAIN)',
  4: 'Not implemented',
  5: 'Refused'
}

function decodeDns(p: Buffer, rec: Draft, flagErrors: boolean, label: string): void {
  rec.protocol = label
  try {
    const id = p.readUInt16BE(0)
    const flags = p.readUInt16BE(2)
    const qd = p.readUInt16BE(4)
    const isResponse = (flags & 0x8000) !== 0
    const rcode = flags & 0x000f
    let name = ''
    let qtype = 0
    if (qd > 0) {
      let o = 12
      const labels: string[] = []
      for (;;) {
        const l = p[o]
        if (l === undefined) throw new RangeError('short dns name')
        if (l === 0) {
          o++
          break
        }
        if ((l & 0xc0) === 0xc0) {
          o += 2
          break
        }
        labels.push(p.toString('latin1', o + 1, o + 1 + l))
        o += 1 + l
      }
      name = labels.join('.') || '<Root>'
      qtype = p.readUInt16BE(o)
    }
    const t = DNS_TYPES[qtype] ?? `type ${qtype}`
    if (isResponse) {
      const status = rcode === 0 ? '' : ` ${DNS_RCODES[rcode] ?? `rcode ${rcode}`}`
      rec.info = `Standard query response 0x${hex(id, 4)}${status} ${t} ${name}`.replace(/\s+/g, ' ').trim()
      if (rcode !== 0 && flagErrors) fail(rec, `DNS error: ${DNS_RCODES[rcode] ?? `rcode ${rcode}`}`)
    } else {
      rec.info = `Standard query 0x${hex(id, 4)} ${t} ${name}`.trim()
    }
  } catch {
    rec.info = `${label} message`
  }
}
