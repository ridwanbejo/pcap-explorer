// Node positions as the scene actually draws them: the layout from the analysis step, multiplied by the
// user's "Node spacing" setting. Every scene component reads positions from here.

import { useMemo } from 'react'
import type { CaptureResult } from '@shared/types'
import { useStore } from '../store'

export type Vec3 = [number, number, number]

/** where every node is drawn: layout (or the spot the user dragged it to) times the spacing */
export function scenePositions(capture: CaptureResult, offsets: Record<number, Vec3>, spacing: number): Vec3[] {
  return capture.nodes.map((n, i): Vec3 => {
    const p = offsets[i] ?? n.position
    return [p[0] * spacing, p[1] * spacing, p[2] * spacing]
  })
}

export function useNodePositions(): Vec3[] {
  const capture = useStore((s) => s.capture)
  const spacing = useStore((s) => s.spacing)
  const offsets = useStore((s) => s.nodeOffsets)
  return useMemo(
    () => (capture ? scenePositions(capture, offsets, spacing) : []),
    [capture, spacing, offsets]
  )
}
