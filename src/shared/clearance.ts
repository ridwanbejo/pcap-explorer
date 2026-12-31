// Keeps nodes from sitting on top of each other or on top of somebody else's link.
// Plain math, no dependencies, so the same code runs in the main process (initial layout) and in the
// renderer (while the user drags a node).

export type V3 = [number, number, number]
export interface EdgeRef {
  a: number
  b: number
}

/** closest allowed distance between two node centres (scene units) */
export const NODE_GAP = 3.8
/** closest allowed distance between a node centre and a link that does not belong to it */
export const LINK_GAP = 2.1

const EPS = 1e-6

function sub(p: V3, q: V3): V3 {
  return [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}
const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
const len = (p: V3) => Math.hypot(p[0], p[1], p[2])

/** closest point to `p` on the segment a-b, and how far along (0..1) it is */
function closestOnSegment(p: V3, a: V3, b: V3): { point: V3; t: number } {
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  const t = l2 < EPS ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / l2))
  return { point: [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t], t }
}

/** unit vector from `from` to `to`; when they coincide, a stable arbitrary direction */
function away(to: V3, from: V3, salt: number): V3 {
  const d = sub(to, from)
  const l = len(d)
  if (l > EPS) return [d[0] / l, d[1] / l, d[2] / l]
  const a = (salt * 2.399963) % (Math.PI * 2) // golden angle: different salts spread in different directions
  return [Math.cos(a), Math.sin(a), 0]
}

/**
 * Where node `i` should sit, starting from its wanted position `pos[i]`, so that
 *  - no other node is closer than NODE_GAP,
 *  - no link that does not touch node i passes closer than LINK_GAP,
 *  - none of node i's own links passes closer than LINK_GAP to a node it does not connect to.
 * It nudges the position a little at a time, so the result stays as close as possible to what was asked.
 */
export function resolveNode(i: number, pos: V3[], edges: EdgeRef[], nodeGap = NODE_GAP, linkGap = LINK_GAP): V3 {
  const p: V3 = [pos[i][0], pos[i][1], pos[i][2]]
  const own: number[] = [] // nodes directly linked to i
  const foreign: EdgeRef[] = []
  for (const e of edges) {
    if (e.a === i) own.push(e.b)
    else if (e.b === i) own.push(e.a)
    else foreign.push(e)
  }

  const push = (dir: V3, amount: number) => {
    const m = Math.min(amount, nodeGap * 2) // never jump across the whole scene in one step
    p[0] += dir[0] * m
    p[1] += dir[1] * m
    p[2] += dir[2] * m
  }

  for (let iter = 0; iter < 16; iter++) {
    let moved = false

    // 1. other nodes
    for (let j = 0; j < pos.length; j++) {
      if (j === i) continue
      const d = len(sub(p, pos[j]))
      if (d < nodeGap - 1e-3) {
        push(away(p, pos[j], i + j), nodeGap - d)
        moved = true
      }
    }

    // 2. links that belong to other nodes
    for (const e of foreign) {
      const { point } = closestOnSegment(p, pos[e.a], pos[e.b])
      const d = len(sub(p, point))
      if (d < linkGap - 1e-3) {
        push(away(p, point, i + e.a + e.b), linkGap - d)
        moved = true
      }
    }

    // 3. my own links must not run through nodes they do not connect to
    for (const x of own) {
      for (let q = 0; q < pos.length; q++) {
        if (q === i || q === x) continue
        const { point, t } = closestOnSegment(pos[q], p, pos[x])
        const d = len(sub(point, pos[q]))
        if (d < linkGap - 1e-3) {
          // moving p by v moves the point at fraction t by (1 - t) * v
          push(away(point, pos[q], i + q), (linkGap - d) / Math.max(0.25, 1 - t))
          moved = true
        }
      }
    }

    if (!moved) break
  }
  return p
}

/** How many (node, node) and (node, foreign link) pairs are closer than the gaps. 0 means a clean layout. */
export function countViolations(pos: V3[], edges: EdgeRef[], nodeGap = NODE_GAP, linkGap = LINK_GAP): number {
  let bad = 0
  for (let i = 0; i < pos.length; i++) {
    for (let j = i + 1; j < pos.length; j++) if (len(sub(pos[i], pos[j])) < nodeGap - 0.05) bad++
    for (const e of edges) {
      if (e.a === i || e.b === i) continue
      if (len(sub(pos[i], closestOnSegment(pos[i], pos[e.a], pos[e.b]).point)) < linkGap - 0.05) bad++
    }
  }
  return bad
}

/** Settle every node (busiest first in the given order); a few passes because moving one node affects others. */
export function relaxAll(pos: V3[], edges: EdgeRef[], order: number[], passes = 6): V3[] {
  const out = pos.map((p): V3 => [p[0], p[1], p[2]])
  for (let pass = 0; pass < passes; pass++) {
    let changed = false
    for (const i of order) {
      const next = resolveNode(i, out, edges)
      if (Math.hypot(next[0] - out[i][0], next[1] - out[i][1], next[2] - out[i][2]) > 1e-3) changed = true
      out[i] = next
    }
    if (!changed) break
  }
  return out
}
