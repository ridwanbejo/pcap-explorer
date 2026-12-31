import { useMemo } from 'react'
import { useStore } from '../store'
import { EdgeLine } from './EdgeLine'
import { NetNode } from './NetNode'
import { useNodePositions } from './positions'

export function NetworkGraph() {
  const capture = useStore((s) => s.capture)
  const positions = useNodePositions()

  const badNodes = useMemo(() => {
    const set = new Set<number>()
    if (!capture) return set
    for (const e of capture.edges) {
      if (e.failures > 0) {
        set.add(e.a)
        set.add(e.b)
      }
    }
    return set
  }, [capture])

  if (!capture) return null

  return (
    <group>
      {capture.edges.map((e) => (
        <EdgeLine key={e.id} edge={e} a={positions[e.a]} b={positions[e.b]} />
      ))}
      {capture.nodes.map((n, i) => (
        <NetNode key={n.id} index={i} node={n} position={positions[i]} hasFailure={badNodes.has(i)} />
      ))}
    </group>
  )
}
