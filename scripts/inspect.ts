// Prints how Pcap Explorer interprets a capture file (nodes, edges, failures) without launching the app.
//   npm run inspect -- samples/sample-icmp-ping.pcap
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { buildPacketDetail, loadCapture } from '../src/main/pcap/index.ts'

const file = process.argv[2]
const packetArg = process.argv.indexOf('--packet')
if (!file) {
  console.error('usage: npm run inspect -- <file.pcap|file.pcapng> [--packet N]')
  process.exit(1)
}

const buf = readFileSync(file)
const loaded = await loadCapture(buf, { fileName: basename(file), filePath: file, fileSize: statSync(file).size })
const cap = loaded.result

if (packetArg > 0) {
  // print the layer breakdown and hex dump of one packet, exactly what the detail panel shows
  const no = Number(process.argv[packetArg + 1])
  const loc = loaded.locs[no - 1]
  if (!loc) {
    console.error(`no packet ${no} (capture has ${cap.packets.length})`)
    process.exit(1)
  }
  const detail = buildPacketDetail(no, loc, buf.subarray(loc.offset, loc.offset + loc.capLen))
  console.log(`Packet ${no}: ${detail.capLen} bytes captured`)
  for (const l of detail.layers) {
    console.log(`\n▾ ${l.name} — ${l.summary}  [bytes ${l.start}..${l.end})`)
    for (const f of l.fields) console.log(`    ${f.label.padEnd(28)} ${f.value}  [${f.start}..${f.end})`)
  }
  console.log('')
  for (let o = 0; o < detail.bytes.length; o += 16) {
    const row = detail.bytes.subarray(o, o + 16)
    const hexs = Array.from(row, (b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)
    const ascii = Array.from(row, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('')
    console.log(`${o.toString(16).padStart(4, '0')}  ${hexs}  ${ascii}`)
  }
  process.exit(0)
}

console.log(`${cap.fileName}: ${cap.format}, link type ${cap.linkType}, ${cap.stats.total} packets, ${cap.duration.toFixed(3)} s, ${cap.stats.failed} failed`)
console.log('\nNodes:')
cap.nodes.forEach((n, i) =>
  console.log(`  [${i}] ${n.kind.padEnd(8)} ${n.label.padEnd(18)} ${(n.sublabel ?? '').padEnd(18)} pkts=${n.packets} fail=${n.failures} pos=${n.position.join(',')}`)
)
console.log('\nEdges:')
cap.edges.forEach((e, i) =>
  console.log(`  [${i}] ${cap.nodes[e.a].label} <-> ${cap.nodes[e.b].label}  pkts=${e.packets} failures=${e.failures} => ${e.failures ? 'RED' : 'green'}`)
)
console.log('\nPackets:')
for (const p of cap.packets) {
  const path = p.path.map((i) => cap.nodes[i].label).join(' > ') || '(no path)'
  console.log(`  ${String(p.no).padStart(3)} ${p.rel.toFixed(6)} ${p.protocol.padEnd(7)} ${path}  | ${p.info}${p.failed ? `  !! ${p.failReason}` : ''}`)
}
