// Reads the container format (classic pcap and pcapng) and yields raw packets.
// Protocol decoding happens in decode.ts.

export interface RawPacket {
  /** absolute time, seconds since epoch */
  time: number
  capLen: number
  origLen: number
  linkType: number
  data: Buffer
  /** byte offset of the frame data inside the file, so it can be re-read later */
  offset: number
}

export interface ReadResult {
  format: 'pcap' | 'pcapng'
  linkType: number
  packets: RawPacket[]
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const YIELD_EVERY = 20000

export async function readCapture(
  buf: Buffer,
  onProgress?: (fraction: number) => void
): Promise<ReadResult> {
  if (buf.length < 24) throw new Error('File is too small to be a packet capture.')

  const magic = buf.readUInt32LE(0)
  if (magic === 0x0a0d0d0a) return readPcapng(buf, onProgress)

  let little: boolean
  let nano: boolean
  switch (magic) {
    case 0xa1b2c3d4:
      little = true
      nano = false
      break
    case 0xa1b23c4d:
      little = true
      nano = true
      break
    case 0xd4c3b2a1:
      little = false
      nano = false
      break
    case 0x4d3cb2a1:
      little = false
      nano = true
      break
    default:
      throw new Error(
        'Unrecognized file format. Pcap Explorer opens .pcap and .pcapng captures (not compressed or encrypted files).'
      )
  }
  return readPcap(buf, little, nano, onProgress)
}

async function readPcap(
  buf: Buffer,
  little: boolean,
  nano: boolean,
  onProgress?: (fraction: number) => void
): Promise<ReadResult> {
  const u32 = (o: number) => (little ? buf.readUInt32LE(o) : buf.readUInt32BE(o))
  const linkType = u32(20) & 0x0fffffff
  const packets: RawPacket[] = []
  const div = nano ? 1e9 : 1e6
  let o = 24
  while (o + 16 <= buf.length) {
    const sec = u32(o)
    const frac = u32(o + 4)
    const capLen = u32(o + 8)
    const origLen = u32(o + 12)
    o += 16
    if (o + capLen > buf.length) break // truncated final record
    packets.push({
      time: sec + frac / div,
      capLen,
      origLen,
      linkType,
      data: buf.subarray(o, o + capLen),
      offset: o
    })
    o += capLen
    if (packets.length % YIELD_EVERY === 0) {
      onProgress?.(o / buf.length)
      await tick()
    }
  }
  onProgress?.(1)
  return { format: 'pcap', linkType, packets }
}

interface Iface {
  linkType: number
  /** seconds per timestamp unit */
  resolution: number
}

async function readPcapng(
  buf: Buffer,
  onProgress?: (fraction: number) => void
): Promise<ReadResult> {
  const packets: RawPacket[] = []
  let ifaces: Iface[] = []
  let little = true
  let format0 = -1
  let lastTime = 0
  let o = 0

  while (o + 12 <= buf.length) {
    if (buf.readUInt32LE(o) === 0x0a0d0d0a) {
      // Section Header Block: byte-order magic tells us the endianness of this section
      little = buf.readUInt32LE(o + 8) === 0x1a2b3c4d
      ifaces = []
    }
    const u32 = (p: number) => (little ? buf.readUInt32LE(p) : buf.readUInt32BE(p))
    const u16 = (p: number) => (little ? buf.readUInt16LE(p) : buf.readUInt16BE(p))
    const type = u32(o)
    const len = u32(o + 4)
    if (len < 12 || o + len > buf.length) break
    const body = o + 8
    const blockEnd = o + len - 4

    if (type === 0x00000001) {
      // Interface Description Block
      const linkType = u16(body)
      let resolution = 1e-6
      let p = body + 8
      while (p + 4 <= blockEnd) {
        const code = u16(p)
        const olen = u16(p + 2)
        if (code === 0) break
        if (code === 9 && olen >= 1) {
          const v = buf[p + 4]
          resolution = v & 0x80 ? Math.pow(2, -(v & 0x7f)) : Math.pow(10, -v)
        }
        p += 4 + ((olen + 3) & ~3)
      }
      ifaces.push({ linkType, resolution })
      if (format0 < 0) format0 = linkType
    } else if (type === 0x00000006) {
      // Enhanced Packet Block
      const ifId = u32(body)
      const hi = u32(body + 4)
      const lo = u32(body + 8)
      const capLen = u32(body + 12)
      const origLen = u32(body + 16)
      const iface = ifaces[ifId] ?? ifaces[0] ?? { linkType: 1, resolution: 1e-6 }
      const start = body + 20
      if (start + capLen <= blockEnd + 4) {
        lastTime = (hi * 4294967296 + lo) * iface.resolution
        packets.push({
          time: lastTime,
          capLen,
          origLen,
          linkType: iface.linkType,
          data: buf.subarray(start, start + capLen),
          offset: start
        })
      }
    } else if (type === 0x00000003) {
      // Simple Packet Block (no timestamp)
      const origLen = u32(body)
      const iface = ifaces[0] ?? { linkType: 1, resolution: 1e-6 }
      const capLen = Math.min(origLen, blockEnd - (body + 4))
      packets.push({
        time: lastTime,
        capLen,
        origLen,
        linkType: iface.linkType,
        data: buf.subarray(body + 4, body + 4 + capLen),
        offset: body + 4
      })
    }

    o += len
    if (packets.length > 0 && packets.length % YIELD_EVERY === 0) {
      onProgress?.(o / buf.length)
      await tick()
    }
  }
  onProgress?.(1)
  return { format: 'pcapng', linkType: format0 < 0 ? 1 : format0, packets }
}
