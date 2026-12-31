// Highlights the packet selected in the table: its route is drawn as a bright yellow line through the
// nodes it travels over, and a pulsing marker rides along that route in sync with the playback clock
// (waiting at the source before the packet is sent, resting at the destination afterwards).

import { Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Mesh } from 'three'
import { clock, flightWindow } from '../playback'
import { useStore } from '../store'
import { useNodePositions } from './positions'

export function PacketMarker() {
  const capture = useStore((s) => s.capture)
  const no = useStore((s) => s.selectedPacket)
  const marker = useRef<Mesh>(null)
  const positions = useNodePositions()

  const packet = capture && no !== null ? capture.packets[no - 1] : undefined
  const points = useMemo<[number, number, number][] | null>(() => {
    if (!capture || !packet || packet.path.length < 2) return null
    return packet.path.map((i) => positions[i])
  }, [capture, packet, positions])

  useFrame(({ clock: three }) => {
    const m = marker.current
    if (!m || !points || !packet) return
    const progress = Math.min(1, Math.max(0, (clock.t - packet.rel) / flightWindow()))
    const segs = points.length - 1
    const x = progress * segs
    const seg = Math.min(Math.floor(x), segs - 1)
    const f = x - seg
    const e = f * f * (3 - 2 * f)
    const a = points[seg]
    const b = points[seg + 1]
    m.position.set(a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e)
    m.scale.setScalar(1 + 0.18 * Math.sin(three.elapsedTime * 6))
  })

  if (!points) return null
  return (
    <group>
      <Line points={points} color="#facc15" lineWidth={5} depthTest={false} renderOrder={5} />
      <mesh ref={marker} renderOrder={6}>
        <sphereGeometry args={[0.32, 20, 20]} />
        <meshBasicMaterial color="#facc15" transparent opacity={0.9} depthTest={false} toneMapped={false} />
      </mesh>
    </group>
  )
}
