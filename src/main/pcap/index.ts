import type { CaptureResult, LoadProgress, PacketDetail } from '../../shared/types.ts'
import { analyze } from './analyze.ts'
import { decodePacket } from './decode.ts'
import type { Decoded } from './decode.ts'
import { dissect } from './dissect.ts'
import type { DissectMeta } from './dissect.ts'
import { readCapture } from './reader.ts'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Where one packet lives in the file, plus what the decoder said about it. */
export interface PacketLoc {
  offset: number
  capLen: number
  origLen: number
  linkType: number
  time: number
  protocol: string
  info: string
}

export interface LoadedCapture {
  result: CaptureResult
  /** same order as result.packets (index = packet no. - 1) */
  locs: PacketLoc[]
}

export interface FileInfo {
  fileName: string
  filePath: string
  fileSize: number
}

/**
 * Parse a capture buffer into a ready-to-render CaptureResult.
 * Progress is reported as an overall percentage; the parse yields to the event loop regularly so
 * the window (and its loading popup) stays responsive.
 */
export async function loadCapture(
  buf: Buffer,
  info: FileInfo,
  onProgress?: (p: LoadProgress) => void
): Promise<LoadedCapture> {
  // reading the container: 10..45 %
  const read = await readCapture(buf, (f) => onProgress?.({ phase: 'parsing', percent: 10 + Math.round(f * 35) }))
  if (read.packets.length === 0) {
    throw new Error('No packets were found in this file. Is it a valid .pcap / .pcapng capture?')
  }

  // decoding protocols: 45..85 %
  const decoded: Decoded[] = new Array(read.packets.length)
  for (let i = 0; i < read.packets.length; i++) {
    decoded[i] = decodePacket(read.packets[i])
    if (i % 5000 === 4999) {
      onProgress?.({ phase: 'parsing', percent: 45 + Math.round((i / read.packets.length) * 40) })
      await tick()
    }
  }

  // sort by time (pcapng files with several interfaces are not guaranteed to be ordered)
  let sorted = true
  for (let i = 1; i < decoded.length; i++) {
    if (decoded[i].rec.time < decoded[i - 1].rec.time) {
      sorted = false
      break
    }
  }
  if (!sorted) decoded.sort((a, b) => a.rec.time - b.rec.time)

  onProgress?.({ phase: 'analyzing', percent: 88 })
  await tick()
  const a = analyze(decoded)
  onProgress?.({ phase: 'analyzing', percent: 100 })

  const locs: PacketLoc[] = decoded.map(({ raw, rec }) => ({
    offset: raw.offset,
    capLen: raw.capLen,
    origLen: raw.origLen || raw.capLen,
    linkType: raw.linkType,
    time: rec.time,
    protocol: rec.protocol,
    info: rec.info
  }))

  return {
    result: {
      ...info,
      format: read.format,
      linkType: read.linkType,
      firstTime: a.firstTime,
      duration: a.duration,
      packets: a.packets,
      nodes: a.nodes,
      edges: a.edges,
      stats: a.stats
    },
    locs
  }
}

/** Layer breakdown + raw bytes for one packet, given the frame bytes re-read from the file. */
export function buildPacketDetail(no: number, loc: PacketLoc, bytes: Buffer): PacketDetail {
  const meta: DissectMeta = {
    no,
    time: loc.time,
    origLen: loc.origLen,
    capLen: loc.capLen,
    linkType: loc.linkType,
    protocol: loc.protocol,
    info: loc.info
  }
  return {
    no,
    bytes: new Uint8Array(bytes),
    capLen: loc.capLen,
    origLen: loc.origLen,
    layers: dissect(bytes, meta)
  }
}
