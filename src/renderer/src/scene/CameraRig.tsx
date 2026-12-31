// Bridges the sidebar / menu camera commands to the OrbitControls and frames the network on load.

import { useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useStore } from '../store'
import { useNodePositions } from './positions'

interface ControlsLike {
  target: THREE.Vector3
  update(): void
}

const MIN_DISTANCE = 3
const MAX_DISTANCE = 250
const ROTATE_STEP = 0.35

export function CameraRig() {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as unknown as ControlsLike | null
  const size = useThree((s) => s.size)
  const capture = useStore((s) => s.capture)
  const cmd = useStore((s) => s.cameraCommand)
  const spacing = useStore((s) => s.spacing)
  const positions = useNodePositions()
  const lastSpacing = useRef(spacing)

  // the latest viewport size, readable from effects without re-running them on every resize
  const sizeRef = useRef(size)
  sizeRef.current = size

  const fit = () => {
    if (!capture || capture.nodes.length === 0) return
    const min = new THREE.Vector3(Infinity, Infinity, Infinity)
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
    const pts = positions.map((p) => new THREE.Vector3(...p))
    pts.forEach((p) => {
      min.min(p)
      max.max(p)
    })
    const center = min.clone().add(max).multiplyScalar(0.5)
    const radius = pts.reduce((r, p) => Math.max(r, p.distanceTo(center)), 0) + 2

    const persp = camera as THREE.PerspectiveCamera
    const vfov = THREE.MathUtils.degToRad(persp.fov)
    const aspect = sizeRef.current.width / Math.max(1, sizeRef.current.height)
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect)
    const half = Math.min(vfov, hfov) / 2
    const distance = THREE.MathUtils.clamp((radius / Math.sin(half)) * 0.9, 10, MAX_DISTANCE)

    lastSpacing.current = spacing
    const dir = new THREE.Vector3(0.18, 0.28, 1).normalize()
    camera.position.copy(center).addScaledVector(dir, distance)
    if (controls) {
      controls.target.copy(center)
      controls.update()
    } else {
      camera.lookAt(center)
    }
  }

  // frame the network whenever a capture is opened
  useEffect(() => {
    fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capture, controls])

  // changing the node spacing scales the whole scene around the origin: scale the camera with it so the
  // current viewing angle and framing stay the same
  useEffect(() => {
    const ratio = spacing / lastSpacing.current
    lastSpacing.current = spacing
    if (ratio === 1 || !controls) return
    camera.position.multiplyScalar(ratio)
    controls.target.multiplyScalar(ratio)
    controls.update()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spacing])

  useEffect(() => {
    if (!cmd) return
    if (cmd.type === 'reset') {
      fit()
      return
    }
    if (!controls) return

    const target = controls.target
    const offset = camera.position.clone().sub(target)

    switch (cmd.type) {
      case 'zoom-in':
        offset.multiplyScalar(0.8)
        break
      case 'zoom-out':
        offset.multiplyScalar(1.25)
        break
      case 'rotate-left':
      case 'rotate-right':
      case 'rotate-up':
      case 'rotate-down': {
        const sph = new THREE.Spherical().setFromVector3(offset)
        if (cmd.type === 'rotate-left') sph.theta -= ROTATE_STEP
        if (cmd.type === 'rotate-right') sph.theta += ROTATE_STEP
        if (cmd.type === 'rotate-up') sph.phi = Math.max(0.1, sph.phi - ROTATE_STEP)
        if (cmd.type === 'rotate-down') sph.phi = Math.min(Math.PI - 0.1, sph.phi + ROTATE_STEP)
        offset.setFromSpherical(sph)
        break
      }
      case 'pan-left':
      case 'pan-right':
      case 'pan-up':
      case 'pan-down': {
        const step = offset.length() * 0.12
        const forward = offset.clone().negate().normalize()
        const right = forward.clone().cross(camera.up).normalize()
        const up = right.clone().cross(forward).normalize()
        const delta = new THREE.Vector3()
        if (cmd.type === 'pan-left') delta.addScaledVector(right, -step)
        if (cmd.type === 'pan-right') delta.addScaledVector(right, step)
        if (cmd.type === 'pan-up') delta.addScaledVector(up, step)
        if (cmd.type === 'pan-down') delta.addScaledVector(up, -step)
        target.add(delta)
        break
      }
    }

    offset.setLength(THREE.MathUtils.clamp(offset.length(), MIN_DISTANCE, MAX_DISTANCE))
    camera.position.copy(target).add(offset)
    controls.update()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cmd])

  return null
}
