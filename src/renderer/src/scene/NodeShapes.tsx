// Basic 3D stand-ins for each kind of network device, built from primitives.
// Each shape is roughly 1.6 units wide and centred on the origin.

import type { NodeKind } from '@shared/types'
import { KIND_COLOR } from './colors'

interface MatProps {
  color: string
  glow: number
  opacity?: number
}

function Mat({ color, glow, opacity = 1 }: MatProps) {
  return (
    <meshStandardMaterial
      color={color}
      emissive={color}
      emissiveIntensity={glow}
      metalness={0.25}
      roughness={0.45}
      transparent={opacity < 1}
      opacity={opacity}
    />
  )
}

interface ShapeProps {
  glow: number
}

function Pc({ glow }: ShapeProps) {
  const c = KIND_COLOR.pc
  return (
    <group>
      {/* monitor */}
      <mesh position={[0, 0.35, 0]}>
        <boxGeometry args={[1.5, 1, 0.12]} />
        <Mat color={c} glow={glow} />
      </mesh>
      {/* screen */}
      <mesh position={[0, 0.35, 0.065]}>
        <boxGeometry args={[1.3, 0.8, 0.02]} />
        <meshStandardMaterial color="#0b1b33" emissive="#2b6cb0" emissiveIntensity={0.6 + glow} />
      </mesh>
      {/* neck + base */}
      <mesh position={[0, -0.28, 0]}>
        <boxGeometry args={[0.16, 0.36, 0.16]} />
        <Mat color={c} glow={glow} />
      </mesh>
      <mesh position={[0, -0.5, 0]}>
        <boxGeometry args={[0.8, 0.06, 0.5]} />
        <Mat color={c} glow={glow} />
      </mesh>
    </group>
  )
}

function Server({ glow }: ShapeProps) {
  const c = KIND_COLOR.server
  return (
    <group>
      {[-0.5, 0, 0.5].map((y) => (
        <group key={y} position={[0, y, 0]}>
          <mesh>
            <boxGeometry args={[1.2, 0.4, 0.9]} />
            <Mat color={c} glow={glow} />
          </mesh>
          <mesh position={[-0.42, 0, 0.46]}>
            <sphereGeometry args={[0.05, 10, 10]} />
            <meshBasicMaterial color="#4ade80" />
          </mesh>
          <mesh position={[-0.28, 0, 0.46]}>
            <sphereGeometry args={[0.05, 10, 10]} />
            <meshBasicMaterial color="#facc15" />
          </mesh>
          <mesh position={[0.25, 0, 0.46]}>
            <boxGeometry args={[0.5, 0.08, 0.02]} />
            <meshStandardMaterial color="#1e1b4b" />
          </mesh>
        </group>
      ))}
    </group>
  )
}

function Router({ glow }: ShapeProps) {
  const c = KIND_COLOR.router
  return (
    <group>
      <mesh position={[0, -0.2, 0]}>
        <cylinderGeometry args={[0.85, 0.95, 0.35, 32]} />
        <Mat color={c} glow={glow} />
      </mesh>
      {[-0.4, 0.4].map((x) => (
        <mesh key={x} position={[x, 0.3, 0]} rotation={[0, 0, x * -0.3]}>
          <cylinderGeometry args={[0.05, 0.05, 0.9, 10]} />
          <Mat color={c} glow={glow} />
        </mesh>
      ))}
      {[-0.4, -0.15, 0.1, 0.35].map((x) => (
        <mesh key={x} position={[x, -0.2, 0.8]}>
          <sphereGeometry args={[0.045, 10, 10]} />
          <meshBasicMaterial color="#4ade80" />
        </mesh>
      ))}
      <mesh position={[0, 0.0, 0]}>
        <torusGeometry args={[0.7, 0.025, 8, 40]} />
        <meshBasicMaterial color="#fff3e0" />
      </mesh>
    </group>
  )
}

function Switch({ glow }: ShapeProps) {
  const c = KIND_COLOR.switch
  return (
    <group>
      <mesh>
        <boxGeometry args={[1.9, 0.4, 0.95]} />
        <Mat color={c} glow={glow} />
      </mesh>
      {[-0.7, -0.42, -0.14, 0.14, 0.42, 0.7].map((x) => (
        <mesh key={x} position={[x, 0, 0.49]}>
          <boxGeometry args={[0.2, 0.14, 0.04]} />
          <meshStandardMaterial color="#042f2e" emissive="#4ade80" emissiveIntensity={0.4} />
        </mesh>
      ))}
    </group>
  )
}

function AccessPoint({ glow }: ShapeProps) {
  const c = KIND_COLOR.ap
  return (
    <group>
      {/* flat body with a status light */}
      <mesh position={[0, -0.45, 0]}>
        <cylinderGeometry args={[0.75, 0.85, 0.22, 32]} />
        <Mat color={c} glow={glow} />
      </mesh>
      <mesh position={[0.45, -0.32, 0.55]}>
        <sphereGeometry args={[0.05, 10, 10]} />
        <meshBasicMaterial color="#4ade80" />
      </mesh>
      {/* antenna */}
      <mesh position={[0, 0.0, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.85, 10]} />
        <Mat color={c} glow={glow} />
      </mesh>
      <mesh position={[0, 0.5, 0]}>
        <sphereGeometry args={[0.12, 14, 14]} />
        <Mat color={c} glow={glow} />
      </mesh>
      {/* radio waves */}
      {[0.38, 0.62].map((r) => (
        <mesh key={r} position={[0, 0.5, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r, 0.02, 8, 36]} />
          <meshBasicMaterial color={c} transparent opacity={0.55} />
        </mesh>
      ))}
    </group>
  )
}

function Internet({ glow }: ShapeProps) {
  const c = KIND_COLOR.internet
  const puffs: Array<[number, number, number, number]> = [
    [0, 0, 0, 0.55],
    [-0.55, -0.12, 0.05, 0.42],
    [0.55, -0.1, 0, 0.45],
    [-0.25, 0.3, -0.05, 0.4],
    [0.25, 0.28, 0.05, 0.42],
    [0, -0.18, 0.2, 0.45]
  ]
  return (
    <group>
      {puffs.map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]}>
          <sphereGeometry args={[r, 20, 20]} />
          <Mat color={c} glow={glow * 0.6} />
        </mesh>
      ))}
    </group>
  )
}

function Unknown({ glow }: ShapeProps) {
  return (
    <mesh>
      <octahedronGeometry args={[0.8]} />
      <Mat color={KIND_COLOR.unknown} glow={glow} />
    </mesh>
  )
}

export function NodeShape({ kind, glow }: { kind: NodeKind; glow: number }) {
  switch (kind) {
    case 'pc':
      return <Pc glow={glow} />
    case 'server':
      return <Server glow={glow} />
    case 'router':
      return <Router glow={glow} />
    case 'switch':
      return <Switch glow={glow} />
    case 'ap':
      return <AccessPoint glow={glow} />
    case 'internet':
      return <Internet glow={glow} />
    default:
      return <Unknown glow={glow} />
  }
}
