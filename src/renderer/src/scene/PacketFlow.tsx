// Animates every packet as a small sphere travelling along its path (source -> switch -> router -> destination).
// All packets share one InstancedMesh and are updated imperatively each frame: no React state in the hot path.

import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { clock, flightWindow } from '../playback'
import { useStore } from '../store'
import { FAIL_COLOR } from './colors'
import { useNodePositions } from './positions'

const MAX_VISIBLE = 1500

export function PacketFlow() {
  const capture = useStore((s) => s.capture)
  const mesh = useRef<THREE.InstancedMesh>(null)

  const positions = useNodePositions()
  // rebuilt only when a capture opens, not while a node is being dragged
  const rels = useMemo(() => (capture ? Float64Array.from(capture.packets, (p) => p.rel) : null), [capture])
  const data = useMemo(() => {
    if (!rels) return null
    return { nodePos: positions.map((p) => new THREE.Vector3(...p)), rels }
  }, [rels, positions])

  const tmp = useMemo(
    () => ({
      dummy: new THREE.Object3D(),
      a: new THREE.Vector3(),
      ok: new THREE.Color('#e6fff0'),
      bad: new THREE.Color(FAIL_COLOR)
    }),
    []
  )

  useFrame((_, dt) => {
    const m = mesh.current
    if (!m || !capture || !data) return

    const win = flightWindow()
    if (clock.playing) {
      clock.t += Math.min(dt, 0.1) * clock.rate * clock.speed
      if (clock.loop && clock.t > clock.duration + win) clock.t = 0
    }
    const t = clock.t

    // first packet that can still be in flight (binary search on the sorted relative times)
    const rels = data.rels
    let lo = 0
    let hi = rels.length
    const from = t - win
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (rels[mid] < from) lo = mid + 1
      else hi = mid
    }

    let k = 0
    for (let i = lo; i < rels.length && k < MAX_VISIBLE; i++) {
      const rel = rels[i]
      if (rel > t) break
      const p = capture.packets[i]
      const segs = p.path.length - 1
      if (segs < 1) continue

      const progress = Math.min(1, (t - rel) / win)
      const x = progress * segs
      const seg = Math.min(Math.floor(x), segs - 1)
      const f = x - seg
      const eased = f * f * (3 - 2 * f)

      tmp.a.lerpVectors(data.nodePos[p.path[seg]], data.nodePos[p.path[seg + 1]], eased)
      tmp.dummy.position.copy(tmp.a)
      tmp.dummy.scale.setScalar(p.failed ? 1.5 : 1)
      tmp.dummy.updateMatrix()
      m.setMatrixAt(k, tmp.dummy.matrix)
      m.setColorAt(k, p.failed ? tmp.bad : tmp.ok)
      k++
    }

    m.count = k
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, MAX_VISIBLE]} frustumCulled={false}>
      <sphereGeometry args={[0.16, 14, 14]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  )
}
