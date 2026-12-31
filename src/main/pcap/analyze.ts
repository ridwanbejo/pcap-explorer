// Turns decoded packets into a network topology (nodes + edges), assigns every packet a path
// through that topology, detects failures and lays the nodes out in 3D.
//
// A capture file does not contain the real topology, so this is inferred:
//   - private addresses            -> local hosts (PC / server)
//   - public addresses             -> "internet" nodes
//   - the Ethernet MAC that local<->public traffic is addressed to / comes from -> the router
//   - two or more local hosts      -> a (virtual) switch between them and the router
//   - Wi-Fi (802.11) captures      -> access points (by BSSID) in place of the switch, and every station
//                                     MAC that sends frames without an IP address becomes a node of its own

import { relaxAll } from '../../shared/clearance.ts'
import type { V3 } from '../../shared/clearance.ts'
import type { CaptureResult, NodeKind, PacketRecord, TopoEdge, TopoNode } from '../../shared/types.ts'
import type { Decoded } from './decode.ts'
import { classifyIp, isUnicastMac, isUnspecified } from './net.ts'

const MAX_INTERNET_NODES = 30
const MAX_ACCESS_POINTS = 12
const MAX_STATIONS = 40

const SERVICE_PORTS = new Set([
  21, 22, 25, 53, 80, 110, 143, 389, 443, 445, 465, 587, 636, 993, 995, 1433, 1521, 3306, 3389, 5432, 6379,
  8080, 8443, 9200, 27017
])

type Tier = 0 | 1 | 2 | 3
/** x position of each tier: local hosts | switch | router | internet */
const TIER_X: Record<Tier, number> = { 0: -11, 1: -5.5, 2: 0, 3: 11 }
/** which way a tier grows when it needs more than one column (-1 left, +1 right, 0 centred) */
const TIER_DIR: Record<Tier, -1 | 0 | 1> = { 0: -1, 1: 0, 2: 0, 3: 1 }
const COL_GAP = 5.5
const ROW_GAP = 4.4
const Z_STAGGER = 1.8

export interface AnalysisResult {
  packets: PacketRecord[]
  nodes: TopoNode[]
  edges: TopoEdge[]
  stats: CaptureResult['stats']
  firstTime: number
  duration: number
}

export function analyze(decoded: Decoded[]): AnalysisResult {
  const firstTime = decoded.length ? decoded[0].rec.time : 0
  markFailures(decoded)

  // ---------------------------------------------------------------- gateway (router) inference
  const gwCount = new Map<string, number>()
  let needsRouter = false
  const bump = (m: string) => gwCount.set(m, (gwCount.get(m) ?? 0) + 1)
  for (const { rec } of decoded) {
    if (!rec.srcIp || !rec.dstIp) continue
    const cs = classifyIp(rec.srcIp)
    const cd = classifyIp(rec.dstIp)
    if (cs === 'private' && cd === 'public') {
      needsRouter = true
      if (rec.dstMac && isUnicastMac(rec.dstMac)) bump(rec.dstMac)
    } else if (cs === 'public' && cd === 'private') {
      needsRouter = true
      if (rec.srcMac && isUnicastMac(rec.srcMac)) bump(rec.srcMac)
    }
  }
  const gwMacs = [...gwCount.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m)
  const gwSet = new Set(gwMacs)

  // private IPs that are sent *from* a gateway MAC are the router's own address(es)
  const routerIpByMac = new Map<string, string>()
  for (const { rec } of decoded) {
    if (rec.srcIp && rec.srcMac && gwSet.has(rec.srcMac) && classifyIp(rec.srcIp) === 'private' && !isUnspecified(rec.srcIp)) {
      if (!routerIpByMac.has(rec.srcMac)) routerIpByMac.set(rec.srcMac, rec.srcIp)
    }
  }

  // ---------------------------------------------------------------- per-host statistics
  interface Host {
    ip: string
    mac?: string
    count: number
    service: number
    client: number
  }
  const hosts = new Map<string, Host>()
  const host = (ip: string): Host => {
    let h = hosts.get(ip)
    if (!h) {
      h = { ip, count: 0, service: 0, client: 0 }
      hosts.set(ip, h)
    }
    return h
  }
  for (const { rec } of decoded) {
    if (rec.srcIp && !isUnspecified(rec.srcIp)) {
      const h = host(rec.srcIp)
      h.count++
      if (!h.mac && rec.srcMac) h.mac = rec.srcMac
      if (rec.srcPort !== undefined && SERVICE_PORTS.has(rec.srcPort)) h.service++
      if (rec.dstPort !== undefined && SERVICE_PORTS.has(rec.dstPort)) h.client++
    }
    if (rec.dstIp && !isUnspecified(rec.dstIp)) host(rec.dstIp).count++
  }

  // ---------------------------------------------------------------- Wi-Fi: access points and stations
  const apStats = new Map<string, { bssid: string; count: number; ssid?: string }>()
  const staCount = new Map<string, number>()
  const staAp = new Map<string, string>() // station MAC -> BSSID of the access point it talks to
  let wireless = false
  for (const { aux } of decoded) {
    const w = aux.wifi
    if (!w) continue
    wireless = true
    const bssid = w.bssid && isUnicastMac(w.bssid) ? w.bssid : undefined
    if (bssid) {
      const ap = apStats.get(bssid) ?? { bssid, count: 0 }
      ap.count++
      if (!ap.ssid && w.ssid) ap.ssid = w.ssid
      apStats.set(bssid, ap)
    }
    if (w.sta && isUnicastMac(w.sta) && w.sta !== bssid) {
      staCount.set(w.sta, (staCount.get(w.sta) ?? 0) + 1)
      if (bssid && !staAp.has(w.sta)) staAp.set(w.sta, bssid)
    }
  }
  const apList = [...apStats.values()].sort((a, b) => b.count - a.count).slice(0, MAX_ACCESS_POINTS)
  const apBssids = new Set(apList.map((a) => a.bssid))

  // ---------------------------------------------------------------- nodes
  const nodes: TopoNode[] = []
  const ipNode = new Map<string, number>()
  const macRouter = new Map<string, number>()
  const addNode = (n: Omit<TopoNode, 'packets' | 'bytes' | 'failures' | 'position'>): number => {
    nodes.push({ ...n, packets: 0, bytes: 0, failures: 0, position: [0, 0, 0] })
    return nodes.length - 1
  }

  // local hosts first (leftmost tier)
  const routerIps = new Set(routerIpByMac.values())
  const localIps: string[] = []
  for (const [ip] of hosts) {
    const hm = hosts.get(ip)!.mac
    if (classifyIp(ip) === 'private' && !routerIps.has(ip) && !(hm && apBssids.has(hm))) localIps.push(ip)
  }
  for (const ip of localIps) {
    const h = hosts.get(ip)!
    const kind: NodeKind = h.service > h.client ? 'server' : 'pc'
    ipNode.set(ip, addNode({ id: `host:${ip}`, kind, label: ip, sublabel: h.mac, ip, mac: h.mac }))
  }

  // Wi-Fi stations whose frames carry no IP address (probes, encrypted data ...) get a node by MAC
  const macNode = new Map<string, number>()
  for (const ip of localIps) {
    const h = hosts.get(ip)!
    if (h.mac) macNode.set(h.mac, ipNode.get(ip)!)
  }
  const stations = [...staCount.entries()]
    .filter(([m]) => !macNode.has(m) && !apBssids.has(m))
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_STATIONS)
  for (const [m] of stations) {
    macNode.set(m, addNode({ id: `sta:${m}`, kind: 'pc', label: m, sublabel: 'Wi-Fi station', mac: m }))
  }

  // switch (a Wi-Fi capture has real access points instead)
  let switchIdx = -1
  if (localIps.length >= 2 && !(wireless && apList.length > 0)) {
    switchIdx = addNode({ id: 'switch:lan', kind: 'switch', label: 'Switch', sublabel: 'inferred' })
  }

  // router(s)
  const routers: number[] = []
  for (const m of gwMacs) {
    const rip = routerIpByMac.get(m)
    // in a Wi-Fi capture the router is often the access point too: say so
    const wifiAp = apStats.get(m)
    const sublabel = wifiAp ? `Access point${wifiAp.ssid ? ` "${wifiAp.ssid}"` : ''}` : (rip ?? m)
    const idx = addNode({ id: `router:${m}`, kind: 'router', label: 'Router', sublabel, ip: rip, mac: m })
    routers.push(idx)
    macRouter.set(m, idx)
    if (rip) ipNode.set(rip, idx)
  }
  if (routers.length === 0 && needsRouter) {
    routers.push(addNode({ id: 'router:inferred', kind: 'router', label: 'Router', sublabel: 'inferred' }))
  }
  // router IPs seen without a matching gateway MAC entry are still the router
  for (const ip of routerIps) if (!ipNode.has(ip) && routers.length) ipNode.set(ip, routers[0])

  // access points; when the router is the access point (same MAC) they are one node
  const apNode = new Map<string, number>()
  for (const ap of apList) {
    const asRouter = macRouter.get(ap.bssid)
    apNode.set(
      ap.bssid,
      asRouter !== undefined
        ? asRouter
        : addNode({ id: `ap:${ap.bssid}`, kind: 'ap', label: ap.ssid || 'Access point', sublabel: ap.bssid, mac: ap.bssid })
    )
    macNode.set(ap.bssid, apNode.get(ap.bssid)!)
  }
  // an access point's own management IP address belongs to it
  for (const h of hosts.values()) {
    if (h.mac && apNode.has(h.mac) && !ipNode.has(h.ip)) ipNode.set(h.ip, apNode.get(h.mac)!)
  }
  // which access point each station is attached to
  const hubOfNode = new Map<number, number>()
  for (const [m, bssid] of staAp) {
    const n = macNode.get(m)
    const ap = apNode.get(bssid)
    if (n !== undefined && ap !== undefined && n !== ap) hubOfNode.set(n, ap)
  }

  // internet hosts (most active first, the rest folded into one node)
  const publicIps = [...hosts.values()]
    .filter((h) => classifyIp(h.ip) === 'public')
    .sort((a, b) => b.count - a.count)
  let otherIdx = -1
  publicIps.forEach((h, i) => {
    if (i < MAX_INTERNET_NODES) {
      ipNode.set(h.ip, addNode({ id: `inet:${h.ip}`, kind: 'internet', label: h.ip, sublabel: 'Internet', ip: h.ip }))
    } else {
      if (otherIdx < 0) {
        otherIdx = addNode({ id: 'inet:other', kind: 'internet', label: 'More hosts', sublabel: '' })
      }
      ipNode.set(h.ip, otherIdx)
    }
  })
  if (otherIdx >= 0) nodes[otherIdx].sublabel = `+${publicIps.length - MAX_INTERNET_NODES} Internet hosts`

  // ---------------------------------------------------------------- routing
  const tierOf = (i: number): Tier => {
    const k = nodes[i].kind
    if (k === 'pc' || k === 'server' || k === 'unknown') return 0
    if (k === 'switch' || k === 'ap') return 1
    if (k === 'router') return 2
    return 3
  }

  const routerFor = (rec: PacketRecordDraft): number => {
    if (routers.length === 0) return -1
    const m = rec.dstMac && macRouter.has(rec.dstMac) ? rec.dstMac : rec.srcMac && macRouter.has(rec.srcMac) ? rec.srcMac : undefined
    return m ? macRouter.get(m)! : routers[0]
  }

  /** the device a local node reaches the rest of the network through: its access point, or the switch */
  const hubOf = (n: number): number => hubOfNode.get(n) ?? switchIdx
  const dedupe = (p: number[]) => p.filter((n, i) => n >= 0 && (i === 0 || n !== p[i - 1]))

  const route = (a: number, b: number, rec: PacketRecordDraft): number[] => {
    if (a === b) return [a]
    if (tierOf(a) > tierOf(b)) return route(b, a, rec).reverse()
    if (tierOf(a) === 0) {
      if (nodes[b].kind === 'ap') return [a, b] // talking to an access point directly
      if (tierOf(b) === 0) return dedupe([a, hubOf(a), hubOf(b), b])
      if (tierOf(b) <= 2) return dedupe([a, hubOf(a), b])
      const r = routerFor(rec)
      if (r < 0) return [a, b]
      return dedupe([a, hubOf(a), r, b])
    }
    return [a, b]
  }

  const broadcastPath = (src: number): number[] => {
    const t = tierOf(src)
    if (t === 0) {
      const hub = hubOf(src) >= 0 ? hubOf(src) : routers.length ? routers[0] : -1
      return hub >= 0 ? [src, hub] : [src]
    }
    if (t === 2 && switchIdx >= 0) return [src, switchIdx]
    return [src]
  }

  const edges: TopoEdge[] = []
  const edgeKey = new Map<string, number>()
  const edgeBetween = (a: number, b: number): number => {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const key = `${lo}|${hi}`
    let idx = edgeKey.get(key)
    if (idx === undefined) {
      idx = edges.length
      edges.push({ id: `${nodes[lo].id}~${nodes[hi].id}`, a: lo, b: hi, packets: 0, bytes: 0, failures: 0 })
      edgeKey.set(key, idx)
    }
    return idx
  }

  const packets: PacketRecord[] = []
  const protocols: Record<string, number> = {}
  let failedCount = 0

  decoded.forEach(({ rec, aux }, i) => {
    let srcNode = rec.srcIp ? ipNode.get(rec.srcIp) : undefined
    let dstNode = rec.dstIp ? ipNode.get(rec.dstIp) : undefined
    if (aux.wifi && !rec.srcIp) {
      // a Wi-Fi frame without IP addresses (association, probe, encrypted data ...): follow the MAC addresses
      srcNode = rec.srcMac ? macNode.get(rec.srcMac) : undefined
      dstNode = rec.dstMac ? macNode.get(rec.dstMac) : undefined
    }
    if (aux.wifi?.kind === 'ctrl') {
      // acknowledgements, RTS / CTS and the like: far too frequent and not a conversation, so only in the table
      srcNode = undefined
      dstNode = undefined
    }
    let path: number[] = []
    if (srcNode !== undefined) {
      if (dstNode !== undefined) path = route(srcNode, dstNode, rec)
      else if (!rec.dstIp || classifyIp(rec.dstIp) !== 'public') path = broadcastPath(srcNode)
    }
    const edgePath: number[] = []
    for (let k = 0; k + 1 < path.length; k++) edgePath.push(edgeBetween(path[k], path[k + 1]))

    const pkt: PacketRecord = { ...rec, no: i + 1, rel: rec.time - firstTime, path, edgePath }
    packets.push(pkt)
    protocols[pkt.protocol] = (protocols[pkt.protocol] ?? 0) + 1
    if (pkt.failed) failedCount++
    for (const n of path) {
      nodes[n].packets++
      nodes[n].bytes += pkt.length
      if (pkt.failed) nodes[n].failures++
    }
    for (const e of edgePath) {
      edges[e].packets++
      edges[e].bytes += pkt.length
      if (pkt.failed) edges[e].failures++
    }
  })

  layout(nodes, tierOf)
  clearNodes(nodes, edges)

  const last = packets.length ? packets[packets.length - 1].rel : 0
  return {
    packets,
    nodes,
    edges,
    stats: { total: packets.length, failed: failedCount, protocols },
    firstTime,
    duration: Math.max(0, last)
  }
}

type PacketRecordDraft = Decoded['rec']

// -------------------------------------------------------------------- failure detection

/** Failures that need the whole capture to be known (unanswered requests). */
function markFailures(decoded: Decoded[]): void {
  const replies = new Set<string>()
  const synResponses = new Set<string>()
  for (const { rec, aux } of decoded) {
    if (aux.echo && !aux.echo.req) replies.add(`${rec.srcIp}>${rec.dstIp}#${aux.echo.id}#${aux.echo.seq}`)
    if ((aux.synAck || aux.rst) && rec.srcIp && rec.dstIp) {
      synResponses.add(`${rec.srcIp}:${rec.srcPort}>${rec.dstIp}:${rec.dstPort}`)
    }
  }
  for (const { rec, aux } of decoded) {
    if (rec.failed) continue
    if (aux.echo?.req) {
      if (!replies.has(`${rec.dstIp}>${rec.srcIp}#${aux.echo.id}#${aux.echo.seq}`)) {
        rec.failed = true
        rec.failReason = 'Echo request without reply (timeout / packet loss)'
      }
    } else if (aux.syn && rec.srcIp && rec.dstIp) {
      if (!synResponses.has(`${rec.dstIp}:${rec.dstPort}>${rec.srcIp}:${rec.srcPort}`)) {
        rec.failed = true
        rec.failReason = 'TCP SYN without response'
      }
    }
  }
}

// -------------------------------------------------------------------- layout

/**
 * Tiered layout: locals | switch | router | internet.
 * Inside a tier the nodes form a roughly square grid (columns grow away from the router), the busiest
 * nodes first, and every other node is pushed forward / back in depth so labels do not overlap.
 * The renderer can scale all positions with the "Node spacing" control.
 */
function layout(nodes: TopoNode[], tierOf: (i: number) => Tier): void {
  const byTier = new Map<Tier, number[]>()
  nodes.forEach((_, i) => {
    const t = tierOf(i)
    if (!byTier.has(t)) byTier.set(t, [])
    byTier.get(t)!.push(i)
  })

  for (const [tier, list] of byTier) {
    list.sort((a, b) => nodes[b].packets - nodes[a].packets)
    const n = list.length
    const rows = n <= 1 ? 1 : Math.min(n, Math.max(2, Math.ceil(Math.sqrt(n * 1.5))))
    const cols = Math.ceil(n / rows)
    const dir = TIER_DIR[tier]

    list.forEach((nodeIdx, k) => {
      const col = Math.floor(k / rows)
      const row = k % rows
      const inCol = col < cols - 1 ? rows : n - rows * (cols - 1)
      const y = ((inCol - 1) / 2 - row) * ROW_GAP
      const x = dir === 0 ? TIER_X[tier] + (col - (cols - 1) / 2) * COL_GAP : TIER_X[tier] + dir * col * COL_GAP
      const z = n > 1 ? ((row + col) % 2 === 0 ? 1 : -1) * Z_STAGGER : 0
      nodes[nodeIdx].position = [round(x), round(y), round(z)]
    })
  }
}

/**
 * The tier grid can still put a link through a node it does not touch (long links to far columns).
 * Nudge nodes until no node sits on another node or on someone else's link. The busiest nodes move last.
 */
function clearNodes(nodes: TopoNode[], edges: TopoEdge[]): void {
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].packets - nodes[b].packets)
  const settled = relaxAll(
    nodes.map((n): V3 => [n.position[0], n.position[1], n.position[2]]),
    edges,
    order
  )
  settled.forEach((p, i) => {
    nodes[i].position = [round(p[0]), round(p[1]), round(p[2])]
  })
}

const round = (v: number) => Math.round(v * 1000) / 1000
