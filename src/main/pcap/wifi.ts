// IEEE 802.11 (Wi-Fi) frame parsing: the Radiotap header that monitor-mode captures put in front of every
// frame (link type 127) and the 802.11 MAC header itself (link types 127 and 105).
// Used by decode.ts for the packet table and by dissect.ts for the detail view.

import { mac } from './decode.ts'

export const LINKTYPE_IEEE802_11 = 105
export const LINKTYPE_IEEE802_11_RADIOTAP = 127

const BROADCAST = 'ff:ff:ff:ff:ff:ff'
const isUnicast = (m: string) => (parseInt(m.slice(0, 2), 16) & 1) === 0

// ------------------------------------------------------------------ Radiotap

export interface Radiotap {
  version: number
  /** bytes before the 802.11 frame */
  len: number
  present: number
  /** the frame ends with a 4-byte frame check sequence */
  fcs: boolean
}

/** Radiotap is always little endian. Only the header length and the "FCS at end" flag matter here. */
export function parseRadiotap(d: Buffer): Radiotap {
  if (d.length < 8) throw new RangeError('short radiotap')
  const len = d.readUInt16LE(2)
  if (len < 8 || len > d.length) throw new RangeError('bad radiotap length')
  const present = d.readUInt32LE(4)

  // more "present" words follow while bit 31 is set
  let p = 8
  let word = present
  while (word & 0x80000000 && p + 4 <= len) {
    word = d.readUInt32LE(p)
    p += 4
  }
  // fields come in bit order, each aligned to its own size: TSFT (8 bytes) is first, then Flags (1 byte)
  if (present & 0x1) p = ((p + 7) & ~7) + 8
  const fcs = !!(present & 0x2) && p < len && (d[p] & 0x10) !== 0
  return { version: d[0], len, present, fcs }
}

// ------------------------------------------------------------------ names

const MGMT: Record<number, string> = {
  0: 'Association Request',
  1: 'Association Response',
  2: 'Reassociation Request',
  3: 'Reassociation Response',
  4: 'Probe Request',
  5: 'Probe Response',
  6: 'Timing Advertisement',
  8: 'Beacon',
  9: 'ATIM',
  10: 'Disassociation',
  11: 'Authentication',
  12: 'Deauthentication',
  13: 'Action',
  14: 'Action (no ack)'
}

const CTRL: Record<number, string> = {
  4: 'Beamforming Report Poll',
  5: 'VHT NDP Announcement',
  7: 'Control Wrapper',
  8: 'Block Ack Request',
  9: 'Block Ack',
  10: 'PS-Poll',
  11: 'Request-to-send',
  12: 'Clear-to-send',
  13: 'Acknowledgement',
  14: 'CF-End',
  15: 'CF-End + CF-Ack'
}

const DATA: Record<number, string> = {
  0: 'Data',
  1: 'Data + CF-Ack',
  2: 'Data + CF-Poll',
  3: 'Data + CF-Ack + CF-Poll',
  4: 'Null function (no data)',
  5: 'CF-Ack (no data)',
  6: 'CF-Poll (no data)',
  7: 'CF-Ack + CF-Poll (no data)'
}

export const TYPE_NAMES = ['Management', 'Control', 'Data', 'Extension']

export const REASONS: Record<number, string> = {
  1: 'unspecified reason',
  2: 'previous authentication no longer valid',
  3: 'station is leaving',
  4: 'inactivity',
  5: 'access point cannot handle more stations',
  6: 'class 2 frame from a non-authenticated station',
  7: 'class 3 frame from a non-associated station',
  8: 'station left the network',
  15: '4-way handshake timeout',
  16: 'group key handshake timeout',
  23: '802.1X authentication failed',
  34: 'poor radio conditions'
}

export const STATUSES: Record<number, string> = {
  0: 'success',
  1: 'unspecified failure',
  10: 'capabilities mismatch',
  12: 'association denied',
  13: 'authentication algorithm not supported',
  14: 'unexpected authentication sequence number',
  15: 'challenge failed',
  16: 'authentication timeout',
  17: 'access point cannot handle more stations',
  18: 'basic rates not supported',
  23: 'spectrum management required',
  30: 'association rejected temporarily',
  31: 'robust management frame policy violation'
}

/** reasons that mean a normal goodbye, not an error */
export const NORMAL_LEAVE = new Set([0, 3, 8])

export const reasonText = (r: number) => `reason ${r}: ${REASONS[r] ?? 'see the 802.11 standard'}`
export const statusText = (s: number) => `status ${s}: ${STATUSES[s] ?? 'see the 802.11 standard'}`

// ------------------------------------------------------------------ 802.11 header

export interface Dot11 {
  type: number
  subtype: number
  /** "Beacon", "QoS Data", "Acknowledgement" ... */
  name: string
  flags: number
  toDS: boolean
  fromDS: boolean
  retry: boolean
  protectedFrame: boolean
  duration: number
  addr1: string
  addr2?: string
  addr3?: string
  addr4?: string
  /** sender and receiver of the payload (what an Ethernet header would call source and destination) */
  src?: string
  dst?: string
  /** the access point's address, when the frame carries one */
  bssid?: string
  /** the non-access-point end of the conversation, when there is one */
  sta?: string
  seq?: number
  qos: boolean
  /** offsets (into the capture buffer) */
  qosOff?: number
  /** first byte after the MAC header: the frame body or payload */
  bodyStart: number
  /** end of the frame, before any FCS */
  end: number
  /** a data frame that carries no payload (null function and similar) */
  noData: boolean
  ssid?: string
  ssidRange?: [number, number]
  authSeq?: number
  status?: number
  statusOff?: number
  reason?: number
  reasonOff?: number
}

/** SSIDs are chosen by whoever runs the network: show only printable characters */
function cleanText(s: string): string {
  return s.replace(/[^\x20-\x7e -￿]/g, '·').slice(0, 64)
}

function readSsid(d: Buffer, p: number, end: number): { ssid: string; range: [number, number] } | undefined {
  while (p + 2 <= end) {
    const id = d[p]
    const l = d[p + 1]
    if (p + 2 + l > end) return undefined
    if (id === 0) return { ssid: cleanText(d.toString('utf8', p + 2, p + 2 + l)), range: [p, p + 2 + l] }
    p += 2 + l
  }
  return undefined
}

/** `s` is where the 802.11 header starts in `d`, `end` where the frame ends (before the FCS) */
export function parseDot11(d: Buffer, s: number, end: number): Dot11 {
  if (end - s < 10) throw new RangeError('short 802.11 frame')
  const fc0 = d[s]
  const flags = d[s + 1]
  const type = (fc0 >> 2) & 3
  const subtype = (fc0 >> 4) & 15
  const toDS = !!(flags & 1)
  const fromDS = !!(flags & 2)

  const f: Dot11 = {
    type,
    subtype,
    name: '',
    flags,
    toDS,
    fromDS,
    retry: !!(flags & 0x08),
    protectedFrame: !!(flags & 0x40),
    duration: d.readUInt16LE(s + 2),
    addr1: mac(d, s + 4),
    qos: false,
    bodyStart: s + 10,
    end,
    noData: false
  }

  if (type === 1) {
    // control frames are short: ACK and CTS only carry the receiver
    f.name = CTRL[subtype] ?? `Control (subtype ${subtype})`
    f.dst = f.addr1
    if (subtype !== 12 && subtype !== 13 && end - s >= 16) {
      f.addr2 = mac(d, s + 10)
      f.src = f.addr2
      f.bodyStart = s + 16
      if (subtype === 10) {
        f.bssid = f.addr1 // PS-Poll goes to the access point
        f.sta = f.addr2
      }
    }
    return f
  }

  if (type === 3) {
    f.name = 'Extension frame'
    return f
  }

  // management and data frames share the 24-byte header
  f.addr2 = mac(d, s + 10)
  f.addr3 = mac(d, s + 16)
  f.seq = d.readUInt16LE(s + 22) >> 4
  let hdr = 24

  if (type === 0) {
    f.name = MGMT[subtype] ?? `Management (subtype ${subtype})`
    f.src = f.addr2
    f.dst = f.addr1
    f.bssid = f.addr3
    // frames sent by the access point have it as transmitter and BSSID; the station is then the receiver
    f.sta = f.addr2 === f.addr3 ? (isUnicast(f.addr1) ? f.addr1 : undefined) : f.addr2
    if (flags & 0x80) hdr += 4 // HT control field
    f.bodyStart = s + hdr
    parseMgmtBody(d, f)
    return f
  }

  // data
  f.qos = !!(subtype & 8)
  f.noData = !!(subtype & 4)
  f.name = f.qos ? (f.noData ? 'QoS Null function (no data)' : 'QoS Data') : (DATA[subtype & 7] ?? 'Data')
  if (toDS && fromDS) {
    f.addr4 = mac(d, s + 24)
    hdr = 30
    f.dst = f.addr3
    f.src = f.addr4
  } else if (toDS) {
    f.bssid = f.addr1
    f.src = f.addr2
    f.dst = f.addr3
    f.sta = f.addr2
  } else if (fromDS) {
    f.bssid = f.addr2
    f.dst = f.addr1
    f.src = f.addr3
    f.sta = f.addr1
  } else {
    f.dst = f.addr1
    f.src = f.addr2
    f.bssid = f.addr3
  }
  if (f.qos) {
    f.qosOff = s + hdr
    hdr += 2
    if (flags & 0x80) hdr += 4 // HT control field
  }
  f.bodyStart = s + hdr
  return f
}

function parseMgmtBody(d: Buffer, f: Dot11): void {
  const p = f.bodyStart
  const end = f.end
  const u16 = (o: number) => (o + 2 <= end ? d.readUInt16LE(o) : undefined)
  const tags = (o: number) => {
    const t = readSsid(d, o, end)
    if (t) {
      f.ssid = t.ssid
      f.ssidRange = t.range
    }
  }
  switch (f.subtype) {
    case 0: // association request
      tags(p + 4)
      break
    case 2: // reassociation request
      tags(p + 10)
      break
    case 1: // association response
    case 3: // reassociation response
      f.status = u16(p + 2)
      f.statusOff = p + 2
      break
    case 4: // probe request
      tags(p)
      break
    case 5: // probe response
    case 8: // beacon
      tags(p + 12)
      break
    case 10: // disassociation
    case 12: // deauthentication
      f.reason = u16(p)
      f.reasonOff = p
      break
    case 11: // authentication
      f.authSeq = u16(p + 2)
      f.status = u16(p + 4)
      f.statusOff = p + 4
      break
  }
}

/** one-line description for the packet table */
export function dot11Info(f: Dot11): string {
  const retry = f.retry ? ' [retry]' : ''
  const shown = (s: string | undefined, empty: string) => (s === undefined ? '' : s === '' ? `, SSID: ${empty}` : `, SSID: "${s}"`)
  switch (f.type === 0 ? f.subtype : -1) {
    case 8:
      return `Beacon${shown(f.ssid, '(hidden)')}${retry}`
    case 4:
      return `Probe Request${shown(f.ssid, '(any network)')}${retry}`
    case 5:
      return `Probe Response${shown(f.ssid, '(hidden)')}${retry}`
    case 0:
    case 2:
      return `${f.name}${shown(f.ssid, '(any network)')}${retry}`
    case 1:
    case 3:
      return `${f.name}, ${statusText(f.status ?? 0)}${retry}`
    case 11:
      return `Authentication, sequence ${f.authSeq ?? '?'}${f.status ? `, ${statusText(f.status)}` : ''}${retry}`
    case 10:
    case 12:
      return `${f.name}, ${reasonText(f.reason ?? 0)}${retry}`
  }
  return `${f.name}${retry}`
}

/** why this frame counts as a failure on the network, or undefined when it does not */
export function dot11Failure(f: Dot11): string | undefined {
  if (f.type !== 0) return undefined
  if ((f.subtype === 10 || f.subtype === 12) && f.reason !== undefined && !NORMAL_LEAVE.has(f.reason)) {
    return `${f.name} (${reasonText(f.reason)})`
  }
  if ((f.subtype === 1 || f.subtype === 3 || f.subtype === 11) && f.status) {
    return `${f.subtype === 11 ? 'Authentication' : 'Association'} refused (${statusText(f.status)})`
  }
  return undefined
}

export { BROADCAST }
