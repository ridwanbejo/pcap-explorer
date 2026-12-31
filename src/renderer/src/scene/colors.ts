import type { NodeKind } from '@shared/types'

export const KIND_COLOR: Record<NodeKind, string> = {
  pc: '#4da3ff',
  server: '#a78bfa',
  router: '#ffa94d',
  switch: '#2dd4bf',
  ap: '#f472b6',
  internet: '#cfe8ff',
  unknown: '#9ca3af'
}

export const KIND_NAME: Record<NodeKind, string> = {
  pc: 'PC',
  server: 'Server',
  router: 'Router',
  switch: 'Switch',
  ap: 'Access point',
  internet: 'Internet',
  unknown: 'Unknown'
}

export const OK_COLOR = '#22c55e'
export const FAIL_COLOR = '#ff3b4d'
