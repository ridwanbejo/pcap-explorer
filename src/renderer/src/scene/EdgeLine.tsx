import { Html, Line } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { TopoEdge } from '@shared/types'
import { FAIL_COLOR, OK_COLOR } from './colors'

interface Props {
  edge: TopoEdge
  a: [number, number, number]
  b: [number, number, number]
}

/** Green when the link only carried healthy packets, red with a pulsing glow when any packet failed. */
export function EdgeLine({ edge, a, b }: Props) {
  const failed = edge.failures > 0
  const points = useMemo<[number, number, number][]>(() => [a, b], [a, b])
  const mid = useMemo<[number, number, number]>(
    () => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.55, (a[2] + b[2]) / 2],
    [a, b]
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const glow = useRef<any>(null)

  useFrame(({ clock }) => {
    if (!failed || !glow.current) return
    glow.current.material.opacity = 0.2 + 0.14 * Math.sin(clock.elapsedTime * 4)
  })

  return (
    <group>
      <Line points={points} color={failed ? FAIL_COLOR : OK_COLOR} lineWidth={failed ? 3.5 : 2.5} />
      {failed && (
        <>
          <Line ref={glow} points={points} color={FAIL_COLOR} lineWidth={12} transparent opacity={0.25} depthWrite={false} />
          <Html position={mid} center distanceFactor={16} style={{ pointerEvents: 'none' }} zIndexRange={[9, 0]}>
            <div className="edge-badge">✖ {edge.failures} failed</div>
          </Html>
        </>
      )}
    </group>
  )
}
