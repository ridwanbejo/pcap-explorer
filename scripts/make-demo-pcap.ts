// Generates samples/demo-network.pcap: a small synthetic capture with two PCs, a file server, a router
// and several Internet hosts, including deliberate failures so the red lines / highlights can be tried:
//   - DNS NXDOMAIN, TCP connection refused (RST), an unanswered ping, an ICMP "port unreachable".
//
//   npm run demo:generate
import { writeFileSync } from 'node:fs'

const macOf = (s: string) => Buffer.from(s.replace(/:/g, ''), 'hex')
const ipOf = (s: string) => Buffer.from(s.split('.').map(Number))

function checksum(b: Buffer, init = 0): number {
  let sum = init
  for (let i = 0; i + 1 < b.length; i += 2) sum += b.readUInt16BE(i)
  if (b.length % 2) sum += b[b.length - 1] << 8
  while (sum >> 16) sum = (sum & 0xffff) + (sum >> 16)
  return ~sum & 0xffff
}

let ipId = 1
function ipv4(src: string, dst: string, proto: number, payload: Buffer, ttl = 64): Buffer {
  const h = Buffer.alloc(20)
  h[0] = 0x45
  h.writeUInt16BE(20 + payload.length, 2)
  h.writeUInt16BE(ipId++, 4)
  h.writeUInt16BE(0x4000, 6)
  h[8] = ttl
  h[9] = proto
  ipOf(src).copy(h, 12)
  ipOf(dst).copy(h, 16)
  h.writeUInt16BE(checksum(h), 10)
  return Buffer.concat([h, payload])
}

function pseudo(src: string, dst: string, proto: number, len: number): number {
  const p = Buffer.alloc(12)
  ipOf(src).copy(p, 0)
  ipOf(dst).copy(p, 4)
  p[9] = proto
  p.writeUInt16BE(len, 10)
  let sum = 0
  for (let i = 0; i < 12; i += 2) sum += p.readUInt16BE(i)
  return sum
}

function eth(dst: string, src: string, type: number, payload: Buffer): Buffer {
  const h = Buffer.alloc(14)
  macOf(dst).copy(h, 0)
  macOf(src).copy(h, 6)
  h.writeUInt16BE(type, 12)
  const frame = Buffer.concat([h, payload])
  return frame.length < 60 ? Buffer.concat([frame, Buffer.alloc(60 - frame.length)]) : frame
}

function icmp(type: number, code: number, rest: Buffer): Buffer {
  const m = Buffer.concat([Buffer.from([type, code, 0, 0]), rest])
  m.writeUInt16BE(checksum(m), 2)
  return m
}

function echo(type: 0 | 8, id: number, seq: number): Buffer {
  const rest = Buffer.alloc(4 + 32)
  rest.writeUInt16BE(id, 0)
  rest.writeUInt16BE(seq, 2)
  for (let i = 0; i < 32; i++) rest[4 + i] = 0x20 + i
  return icmp(type, 0, rest)
}

function tcp(src: string, dst: string, sp: number, dp: number, seq: number, ack: number, flags: number, data = Buffer.alloc(0)): Buffer {
  const h = Buffer.alloc(20)
  h.writeUInt16BE(sp, 0)
  h.writeUInt16BE(dp, 2)
  h.writeUInt32BE(seq, 4)
  h.writeUInt32BE(ack, 8)
  h[12] = 5 << 4
  h[13] = flags
  h.writeUInt16BE(64240, 14)
  const seg = Buffer.concat([h, data])
  seg.writeUInt16BE(checksum(seg, pseudo(src, dst, 6, seg.length)), 16)
  return ipv4(src, dst, 6, seg, src.startsWith('192.168.') ? 64 : 56)
}

function udp(src: string, dst: string, sp: number, dp: number, data: Buffer): Buffer {
  const h = Buffer.alloc(8)
  h.writeUInt16BE(sp, 0)
  h.writeUInt16BE(dp, 2)
  h.writeUInt16BE(8 + data.length, 4)
  const seg = Buffer.concat([h, data])
  seg.writeUInt16BE(checksum(seg, pseudo(src, dst, 17, seg.length)) || 0xffff, 6)
  return ipv4(src, dst, 17, seg, src.startsWith('192.168.') ? 64 : 56)
}

function dns(id: number, name: string, response: boolean, rcode: number): Buffer {
  const h = Buffer.alloc(12)
  h.writeUInt16BE(id, 0)
  h.writeUInt16BE((response ? 0x8180 : 0x0100) | rcode, 2)
  h.writeUInt16BE(1, 4)
  h.writeUInt16BE(response && rcode === 0 ? 1 : 0, 6)
  const q = Buffer.concat([
    ...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l, 'latin1')])),
    Buffer.from([0, 0, 1, 0, 1])
  ])
  const answer = response && rcode === 0 ? Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 1, 0x2c, 0, 4, 93, 184, 216, 34]) : Buffer.alloc(0)
  return Buffer.concat([h, q, answer])
}

function arp(op: 1 | 2, sha: string, spa: string, tha: string, tpa: string): Buffer {
  const b = Buffer.alloc(28)
  b.writeUInt16BE(1, 0)
  b.writeUInt16BE(0x0800, 2)
  b[4] = 6
  b[5] = 4
  b.writeUInt16BE(op, 6)
  macOf(sha).copy(b, 8)
  ipOf(spa).copy(b, 14)
  macOf(tha).copy(b, 18)
  ipOf(tpa).copy(b, 24)
  return b
}

// ------------------------------------------------------------------ scenario
const PC1 = { ip: '192.168.1.100', mac: '00:1c:42:a1:b2:01' }
const PC2 = { ip: '192.168.1.101', mac: '00:1c:42:a1:b2:02' }
const SRV = { ip: '192.168.1.10', mac: '00:1c:42:a1:b2:10' }
const GW = { ip: '192.168.1.1', mac: '00:50:56:e0:00:01' }
const SYN = 0x02, ACK = 0x10, PSH = 0x08, RST = 0x04

const frames: { t: number; f: Buffer }[] = []
let t = 0
const at = (dt: number) => (t += dt)
const add = (f: Buffer) => frames.push({ t, f })

// ARP: PC1 looks up the gateway
at(0)
add(eth('ff:ff:ff:ff:ff:ff', PC1.mac, 0x0806, arp(1, PC1.mac, PC1.ip, '00:00:00:00:00:00', GW.ip)))
at(0.001)
add(eth(PC1.mac, GW.mac, 0x0806, arp(2, GW.mac, GW.ip, PC1.mac, PC1.ip)))

// DNS ok + DNS failure (NXDOMAIN)
at(0.2)
add(eth(GW.mac, PC1.mac, 0x0800, udp(PC1.ip, '8.8.8.8', 53011, 53, dns(0x1a2b, 'example.com', false, 0))))
at(0.02)
add(eth(PC1.mac, GW.mac, 0x0800, udp('8.8.8.8', PC1.ip, 53, 53011, dns(0x1a2b, 'example.com', true, 0))))
at(0.3)
add(eth(GW.mac, PC1.mac, 0x0800, udp(PC1.ip, '8.8.8.8', 53012, 53, dns(0x1a2c, 'no-such-host.invalid', false, 0))))
at(0.02)
add(eth(PC1.mac, GW.mac, 0x0800, udp('8.8.8.8', PC1.ip, 53, 53012, dns(0x1a2c, 'no-such-host.invalid', true, 3))))

// HTTPS: PC1 -> 93.184.216.34 (TLS handshake records)
const hello = Buffer.concat([Buffer.from([0x16, 0x03, 0x01, 0x00, 0xc8]), Buffer.alloc(40, 1)])
const shello = Buffer.concat([Buffer.from([0x16, 0x03, 0x03, 0x00, 0x7a]), Buffer.alloc(40, 2)])
at(0.2)
add(eth(GW.mac, PC1.mac, 0x0800, tcp(PC1.ip, '93.184.216.34', 50123, 443, 1000, 0, SYN)))
at(0.03)
add(eth(PC1.mac, GW.mac, 0x0800, tcp('93.184.216.34', PC1.ip, 443, 50123, 5000, 1001, SYN | ACK)))
at(0.001)
add(eth(GW.mac, PC1.mac, 0x0800, tcp(PC1.ip, '93.184.216.34', 50123, 443, 1001, 5001, ACK)))
at(0.002)
add(eth(GW.mac, PC1.mac, 0x0800, tcp(PC1.ip, '93.184.216.34', 50123, 443, 1001, 5001, PSH | ACK, hello)))
at(0.03)
add(eth(PC1.mac, GW.mac, 0x0800, tcp('93.184.216.34', PC1.ip, 443, 50123, 5001, 1046, PSH | ACK, shello)))

// Connection refused: PC2 -> 198.51.100.7:8080 answered with RST
at(0.4)
add(eth(GW.mac, PC2.mac, 0x0800, tcp(PC2.ip, '198.51.100.7', 50200, 8080, 7000, 0, SYN)))
at(0.04)
add(eth(PC2.mac, GW.mac, 0x0800, tcp('198.51.100.7', PC2.ip, 8080, 50200, 0, 7001, RST | ACK)))

// File server traffic inside the LAN (PC2 -> server :445)
at(0.3)
add(eth(SRV.mac, PC2.mac, 0x0800, tcp(PC2.ip, SRV.ip, 50300, 445, 100, 0, SYN)))
at(0.001)
add(eth(PC2.mac, SRV.mac, 0x0800, tcp(SRV.ip, PC2.ip, 445, 50300, 900, 101, SYN | ACK)))
at(0.001)
add(eth(SRV.mac, PC2.mac, 0x0800, tcp(PC2.ip, SRV.ip, 50300, 445, 101, 901, ACK)))

// Ping 203.0.113.10: two replies, the third request is lost
for (let seq = 1; seq <= 3; seq++) {
  at(seq === 1 ? 0.5 : 1)
  add(eth(GW.mac, PC1.mac, 0x0800, ipv4(PC1.ip, '203.0.113.10', 1, echo(8, 0x4242, seq))))
  if (seq < 3) {
    at(0.025)
    add(eth(PC1.mac, GW.mac, 0x0800, ipv4('203.0.113.10', PC1.ip, 1, echo(0, 0x4242, seq), 56)))
  }
}

// UDP to a closed port: the router answers with ICMP port unreachable
at(0.6)
const probe = udp(PC2.ip, '203.0.113.50', 40000, 9999, Buffer.from('hello'))
add(eth(GW.mac, PC2.mac, 0x0800, probe))
at(0.01)
add(eth(PC2.mac, GW.mac, 0x0800, ipv4(GW.ip, PC2.ip, 1, icmp(3, 3, Buffer.concat([Buffer.alloc(4), probe.subarray(0, 28)])), 255)))

// ------------------------------------------------------------------ write the pcap
const base = 1_765_000_000
const gh = Buffer.alloc(24)
gh.writeUInt32LE(0xa1b2c3d4, 0)
gh.writeUInt16LE(2, 4)
gh.writeUInt16LE(4, 6)
gh.writeUInt32LE(65535, 16)
gh.writeUInt32LE(1, 20)
const parts: Buffer[] = [gh]
for (const { t: ts, f } of frames) {
  const rh = Buffer.alloc(16)
  const sec = Math.floor(ts)
  rh.writeUInt32LE(base + sec, 0)
  rh.writeUInt32LE(Math.round((ts - sec) * 1e6), 4)
  rh.writeUInt32LE(f.length, 8)
  rh.writeUInt32LE(f.length, 12)
  parts.push(rh, f)
}
const out = new URL('../samples/demo-network.pcap', import.meta.url)
writeFileSync(out, Buffer.concat(parts))
console.log(`wrote ${frames.length} packets to samples/demo-network.pcap`)
