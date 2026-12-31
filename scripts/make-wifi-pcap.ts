// Writes samples/wifi-radiotap.pcap: a small made-up Wi-Fi (802.11 + Radiotap, link type 127) capture
// to try the Wi-Fi support with. Run it with `npm run demo:wifi`.
//
// The story: one access point that is also the router ("CoffeeShop"), a laptop that joins and looks up a
// name over DNS, a phone that only sends encrypted data, a station whose authentication is refused,
// and a station that is kicked off for inactivity.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const AP = '00:11:22:33:44:55'
const LAPTOP = 'aa:bb:cc:00:00:01'
const TABLET = 'aa:bb:cc:00:00:02'
const PHONE = 'aa:bb:cc:00:00:03'
const GUEST = 'aa:bb:cc:00:00:04'
const BROADCAST = 'ff:ff:ff:ff:ff:ff'

const mac = (s: string) => Buffer.from(s.replace(/:/g, ''), 'hex')
const ip = (s: string) => Buffer.from(s.split('.').map(Number))
const u16le = (n: number) => {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n)
  return b
}
const u16be = (n: number) => {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(n)
  return b
}

let seq = 0

/** 802.11 MAC header + body. type: 0 management, 1 control, 2 data */
function dot11(type: number, subtype: number, flags: number, a1: string, a2: string | null, a3: string | null, body: Buffer): Buffer {
  const fc = Buffer.from([(subtype << 4) | (type << 2), flags])
  const parts = [fc, u16le(0), mac(a1)]
  if (a2) parts.push(mac(a2))
  if (a3) parts.push(mac(a3), u16le((seq++ & 0xfff) << 4))
  return Buffer.concat([...parts, body])
}

const ssidTag = (name: string) => Buffer.concat([Buffer.from([0, name.length]), Buffer.from(name)])

/** Radiotap header: either the bare 8 bytes, or with TSFT + flags (and the frame then ends in a 4-byte FCS) */
function radiotap(frame: Buffer, withFcs: boolean): Buffer {
  if (!withFcs) return Buffer.concat([Buffer.from([0, 0, 8, 0, 0, 0, 0, 0]), frame])
  const h = Buffer.alloc(17)
  h[2] = 17
  h.writeUInt32LE(0x3, 4) // TSFT + flags present
  h[16] = 0x10 // flags: FCS at the end of the frame
  return Buffer.concat([h, frame, Buffer.alloc(4, 0xee)])
}

const beacon = () =>
  dot11(0, 8, 0, BROADCAST, AP, AP, Buffer.concat([Buffer.alloc(8), u16le(100), u16le(0x0431), ssidTag('CoffeeShop')]))
const probeReq = (sta: string) => dot11(0, 4, 0, BROADCAST, sta, BROADCAST, ssidTag('CoffeeShop'))
const probeResp = (sta: string) =>
  dot11(0, 5, 0, sta, AP, AP, Buffer.concat([Buffer.alloc(8), u16le(100), u16le(0x0431), ssidTag('CoffeeShop')]))
const auth = (from: string, to: string, n: number, status: number) =>
  dot11(0, 11, 0, to, from, AP, Buffer.concat([u16le(0), u16le(n), u16le(status)]))
const assocReq = (sta: string) => dot11(0, 0, 0, AP, sta, AP, Buffer.concat([u16le(0x0431), u16le(10), ssidTag('CoffeeShop')]))
const assocResp = (sta: string, status: number) => dot11(0, 1, 0, sta, AP, AP, Buffer.concat([u16le(0x0431), u16le(status), u16le(1)]))
const deauth = (sta: string, reason: number) => dot11(0, 12, 0, sta, AP, AP, u16le(reason))
const ack = (to: string) => dot11(1, 13, 0, to, null, null, Buffer.alloc(0))

const snap = (etherType: number) => Buffer.concat([Buffer.from([0xaa, 0xaa, 0x03, 0, 0, 0]), u16be(etherType)])

function ipv4(src: string, dst: string, proto: number, payload: Buffer): Buffer {
  const h = Buffer.alloc(20)
  h[0] = 0x45
  h.writeUInt16BE(20 + payload.length, 2)
  h[8] = 64
  h[9] = proto
  ip(src).copy(h, 12)
  ip(dst).copy(h, 16)
  return Buffer.concat([h, payload])
}

function udp(sport: number, dport: number, payload: Buffer): Buffer {
  const h = Buffer.alloc(8)
  h.writeUInt16BE(sport, 0)
  h.writeUInt16BE(dport, 2)
  h.writeUInt16BE(8 + payload.length, 4)
  return Buffer.concat([h, payload])
}

/** DNS query / response for example.com */
function dns(id: number, response: boolean): Buffer {
  const head = Buffer.alloc(12)
  head.writeUInt16BE(id, 0)
  head.writeUInt16BE(response ? 0x8180 : 0x0100, 2)
  head.writeUInt16BE(1, 4)
  head.writeUInt16BE(response ? 1 : 0, 6)
  const name = Buffer.from([7, ...Buffer.from('example'), 3, ...Buffer.from('com'), 0, 0, 1, 0, 1])
  const answer = response ? Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 216, 34]) : Buffer.alloc(0)
  return Buffer.concat([head, name, answer])
}

/** station -> access point (to-DS): receiver = AP, transmitter = station, destination = a3 */
const dataUp = (sta: string, dest: string, ether: number, payload: Buffer) =>
  dot11(2, 8, 0x01, AP, sta, dest, Buffer.concat([u16le(0), snap(ether), payload]))
/** access point -> station (from-DS): receiver = station, transmitter = AP, source = a3 */
const dataDown = (sta: string, src: string, ether: number, payload: Buffer) =>
  dot11(2, 8, 0x02, sta, AP, src, Buffer.concat([u16le(0), snap(ether), payload]))
const encrypted = (up: boolean, sta: string) =>
  up
    ? dot11(2, 8, 0x41, AP, sta, AP, Buffer.concat([u16le(0), Buffer.alloc(48, 0x5a)]))
    : dot11(2, 8, 0x42, sta, AP, AP, Buffer.concat([u16le(0), Buffer.alloc(48, 0xa5)]))

function arpRequest(senderMac: string, senderIp: string, targetIp: string): Buffer {
  const b = Buffer.alloc(28)
  b.writeUInt16BE(1, 0)
  b.writeUInt16BE(0x0800, 2)
  b[4] = 6
  b[5] = 4
  b.writeUInt16BE(1, 6)
  mac(senderMac).copy(b, 8)
  ip(senderIp).copy(b, 14)
  ip(targetIp).copy(b, 24)
  return b
}

// ---------------------------------------------------------------- the capture
const L = '192.168.1.20'
const T = '192.168.1.21'
const frames: Buffer[] = []
const add = (f: Buffer, fcs = false) => frames.push(radiotap(f, fcs))

for (let i = 0; i < 3; i++) add(beacon())
add(probeReq(LAPTOP))
add(probeResp(LAPTOP))
add(ack(LAPTOP))
add(auth(LAPTOP, AP, 1, 0))
add(auth(AP, LAPTOP, 2, 0))
add(assocReq(LAPTOP))
add(assocResp(LAPTOP, 0))
add(dataUp(LAPTOP, BROADCAST, 0x0806, arpRequest(LAPTOP, L, '192.168.1.1')))
add(dataUp(LAPTOP, AP, 0x0800, ipv4(L, '8.8.8.8', 17, udp(53211, 53, dns(0x1234, false)))), true)
add(dataDown(LAPTOP, AP, 0x0800, ipv4('8.8.8.8', L, 17, udp(53, 53211, dns(0x1234, true)))), true)
add(dataUp(TABLET, AP, 0x0800, ipv4(T, '93.184.216.34', 17, udp(40000, 443, Buffer.alloc(40, 1)))))
add(dataDown(TABLET, AP, 0x0800, ipv4('93.184.216.34', T, 17, udp(443, 40000, Buffer.alloc(40, 2)))))
add(dataUp(LAPTOP, TABLET, 0x0800, ipv4(L, T, 17, udp(5000, 5000, Buffer.alloc(16, 3)))))
for (let i = 0; i < 3; i++) {
  add(encrypted(true, PHONE))
  add(encrypted(false, PHONE))
}
add(probeReq(GUEST))
add(auth(GUEST, AP, 1, 0))
add(auth(AP, GUEST, 2, 17)) // refused: the access point is full
add(deauth(TABLET, 4)) // kicked off for inactivity
add(beacon())

// ---------------------------------------------------------------- write the pcap
const header = Buffer.alloc(24)
header.writeUInt32LE(0xa1b2c3d4, 0)
header.writeUInt16LE(2, 4)
header.writeUInt16LE(4, 6)
header.writeUInt32LE(65535, 16)
header.writeUInt32LE(127, 20) // LINKTYPE_IEEE802_11_RADIOTAP

const t0 = 1_780_000_000
const records = frames.flatMap((f, i) => {
  const r = Buffer.alloc(16)
  r.writeUInt32LE(t0 + Math.floor(i / 5), 0)
  r.writeUInt32LE((i % 5) * 200_000, 4)
  r.writeUInt32LE(f.length, 8)
  r.writeUInt32LE(f.length, 12)
  return [r, f]
})

const dir = join(process.cwd(), 'samples')
mkdirSync(dir, { recursive: true })
const out = join(dir, 'wifi-radiotap.pcap')
writeFileSync(out, Buffer.concat([header, ...records]))
console.log(`wrote ${out} (${frames.length} frames)`)
