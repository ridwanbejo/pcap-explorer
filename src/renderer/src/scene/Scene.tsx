import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { selectNode } from '../actions'
import { useStore } from '../store'
import { CameraRig } from './CameraRig'
import { Floor } from './Floor'
import { NetworkGraph } from './NetworkGraph'
import { PacketFlow } from './PacketFlow'
import { PacketMarker } from './PacketMarker'

export function Scene() {
  const tool = useStore((s) => s.tool)
  const autoRotate = useStore((s) => s.autoRotate)

  // the sidebar's Rotate / Pan / Zoom tools decide what a left-drag does
  const mouseButtons = useMemo(
    () => ({
      LEFT: tool === 'rotate' ? THREE.MOUSE.ROTATE : tool === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.DOLLY,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN
    }),
    [tool]
  )

  return (
    <Canvas
      camera={{ position: [4, 8, 28], fov: 50, near: 0.1, far: 1000 }}
      dpr={[1, 2]}
      gl={{ antialias: true }}
      onPointerMissed={() => selectNode(null)}
    >
      <color attach="background" args={['#0a0f1f']} />
      <ambientLight intensity={0.8} />
      <directionalLight position={[10, 18, 12]} intensity={1.8} />
      <directionalLight position={[-12, -6, -10]} intensity={0.6} color="#7aa7ff" />
      <Floor />

      <NetworkGraph />
      <PacketFlow />
      <PacketMarker />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.12}
        minDistance={3}
        maxDistance={250}
        mouseButtons={mouseButtons}
        autoRotate={autoRotate}
        autoRotateSpeed={1.2}
      />
      <CameraRig />
    </Canvas>
  )
}
