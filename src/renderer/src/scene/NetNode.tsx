import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Group, Mesh, MeshBasicMaterial } from 'three'
import { resolveNode } from '@shared/clearance'
import type { TopoNode } from '@shared/types'
import { selectNode } from '../actions'
import { get, set, useStore } from '../store'
import { FAIL_COLOR, KIND_COLOR, KIND_NAME } from './colors'
import { NodeShape } from './NodeShapes'
import { scenePositions } from './positions'
import type { Vec3 } from './positions'

interface Props {
  index: number
  node: TopoNode
  /** scene position (layout * node spacing) */
  position: Vec3
  /** at least one link touching this node carries failed packets */
  hasFailure: boolean
}

export function NetNode({ index, node, position, hasFailure }: Props) {
  const selected = useStore((s) => s.selectedNode === index)
  const showLabels = useStore((s) => s.showLabels)
  const [hover, setHover] = useState(false)
  const group = useRef<Group>(null)
  const halo = useRef<Mesh>(null)

  // make sure the cursor goes back to normal if the node disappears while hovered
  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto'
    }
  }, [])

  useFrame(({ clock }, dt) => {
    const g = group.current
    if (g) {
      const target = hover || selected ? 1.12 : 1
      const s = g.scale.x + (target - g.scale.x) * Math.min(1, dt * 10)
      g.scale.setScalar(s)
    }
    const h = halo.current
    if (h) {
      const pulse = Math.sin(clock.elapsedTime * 4)
      ;(h.material as MeshBasicMaterial).opacity = 0.2 + 0.12 * pulse
      h.scale.setScalar(1 + 0.05 * pulse)
    }
  })

  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null
  const stopDrag = useRef<(() => void) | null>(null)

  // never leave the camera controls locked if the node goes away mid-drag
  useEffect(() => () => stopDrag.current?.(), [])

  // Dragging uses window-level pointer events and its own ray casting. react-three-fiber only fills in
  // `delta` for click events and its pointer capture is easy to lose, so neither is relied on here.
  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    stopDrag.current?.()

    const here = new THREE.Vector3(...position)
    // the node slides on a plane that faces the camera and passes through it
    const normal = camera.getWorldDirection(new THREE.Vector3()).negate()
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, here)
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const hit = new THREE.Vector3()
    const rayAt = (clientX: number, clientY: number): boolean => {
      const r = gl.domElement.getBoundingClientRect()
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      return raycaster.ray.intersectPlane(plane, hit) !== null
    }

    // the other nodes do not move while this one is dragged
    const cap = get().capture
    if (!cap) return
    const others = scenePositions(cap, get().nodeOffsets, get().spacing)

    const startX = e.nativeEvent.clientX
    const startY = e.nativeEvent.clientY
    if (!rayAt(startX, startY)) return
    const grab = hit.clone().sub(here)
    let moved = false

    const move = (ev: globalThis.PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return // still a click
      if (!moved) {
        moved = true
        if (controls) controls.enabled = false // stop OrbitControls rotating while a node is moved
      }
      if (!rayAt(ev.clientX, ev.clientY)) return
      // where the pointer wants the node, then pushed away from other nodes and links so it never sits on one
      const wanted = hit.clone().sub(grab)
      others[index] = [wanted.x, wanted.y, wanted.z]
      const ok = resolveNode(index, others, cap.edges)
      others[index] = ok
      const k = get().spacing
      const next = new THREE.Vector3(ok[0] / k, ok[1] / k, ok[2] / k)
      set({ nodeOffsets: { ...get().nodeOffsets, [index]: [next.x, next.y, next.z] } })
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (controls) controls.enabled = true
      stopDrag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    stopDrag.current = end

    // OrbitControls may already have seen this press; take the controls away right away
    if (controls) controls.enabled = false
    // ...but give them back on a plain click (no movement) so the next orbit drag works
    const restore = () => {
      if (!moved && controls) controls.enabled = true
      window.removeEventListener('pointerup', restore)
    }
    window.addEventListener('pointerup', restore)
  }

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (e.delta > 4) return // it was a drag, not a click
    selectNode(index)
  }

  const glow = selected ? 0.55 : hover ? 0.35 : 0.12

  return (
    <group
      ref={group}
      position={position}
      onClick={onClick}
      onPointerDown={onDown}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHover(true)
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        setHover(false)
        document.body.style.cursor = 'auto'
      }}
    >
      <NodeShape kind={node.kind} glow={glow} />

      {/* generous invisible hit area so small nodes are easy to click */}
      <mesh>
        <sphereGeometry args={[1.2, 12, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* red pulsing halo when a link at this node has failures */}
      {hasFailure && (
        <mesh ref={halo}>
          <sphereGeometry args={[1.45, 24, 24]} />
          <meshBasicMaterial color={FAIL_COLOR} transparent opacity={0.25} depthWrite={false} />
        </mesh>
      )}

      {/* selection ring */}
      {selected && (
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.85, 0]}>
          <torusGeometry args={[1.15, 0.035, 12, 56]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      )}

      {showLabels && (
        <Html position={[0, -1.45, 0]} center distanceFactor={16} style={{ pointerEvents: 'none' }} zIndexRange={[10, 0]}>
          <div className={`node-label${selected ? ' selected' : ''}`}>
            <span className="node-kind" style={{ color: KIND_COLOR[node.kind] }}>
              {KIND_NAME[node.kind]}
            </span>
            <b>{node.label}</b>
            {node.sublabel ? <span className="node-sub">{node.sublabel}</span> : null}
          </div>
        </Html>
      )}
    </group>
  )
}
