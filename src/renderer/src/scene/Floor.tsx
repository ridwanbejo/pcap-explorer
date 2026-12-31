import { useMemo } from 'react'
import { useNodePositions } from './positions'

/** Reference grid that sits just below the lowest node and grows with the layout. */
export function Floor() {
  const positions = useNodePositions()
  const { y, size } = useMemo(() => {
    if (positions.length === 0) return { y: -4.5, size: 90 }
    let minY = Infinity
    let extent = 0
    for (const p of positions) {
      minY = Math.min(minY, p[1])
      extent = Math.max(extent, Math.abs(p[0]), Math.abs(p[2]))
    }
    return { y: minY - 3.5, size: Math.max(90, Math.ceil((extent * 2.6) / 10) * 10) }
  }, [positions])

  return <gridHelper key={size} args={[size, size, '#1c2a4d', '#121b36']} position={[0, y, 0]} />
}
