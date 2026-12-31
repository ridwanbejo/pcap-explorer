// Remembers where the user dragged nodes to, per capture file, so a layout survives closing the app.
// Stored as JSON in the app's own data folder; best effort, a failure just means the layout is not remembered.

import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SavedLayout } from '../shared/types.ts'

interface Entry {
  size: number
  savedAt: number
  layout: SavedLayout
}

const MAX_ENTRIES = 200
const file = () => join(app.getPath('userData'), 'node-layouts.json')

function readAll(): Record<string, Entry> {
  try {
    const data = JSON.parse(readFileSync(file(), 'utf8')) as unknown
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, Entry>
  } catch {
    /* nothing saved yet */
  }
  return {}
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** only trust what is shaped like a layout, a hand-edited or damaged file must not reach the renderer */
function clean(layout: unknown): SavedLayout | null {
  if (!layout || typeof layout !== 'object') return null
  const l = layout as Partial<SavedLayout>
  if (!finite(l.spacing) || !l.nodes || typeof l.nodes !== 'object') return null
  const nodes: SavedLayout['nodes'] = {}
  for (const [id, p] of Object.entries(l.nodes)) {
    if (Array.isArray(p) && p.length === 3 && p.every(finite)) nodes[id] = [p[0], p[1], p[2]]
  }
  return { spacing: l.spacing, nodes }
}

/** `size` is the capture's file size: a file that changed since the layout was saved gets no layout */
export function loadLayout(path: string, size: number): SavedLayout | null {
  const e = readAll()[path]
  return e && e.size === size ? clean(e.layout) : null
}

/** a null layout (nothing moved, default spacing) removes the saved one */
export function saveLayout(path: string, size: number, layout: SavedLayout | null): void {
  try {
    const all = readAll()
    const cleaned = clean(layout)
    if (cleaned) all[path] = { size, savedAt: Date.now(), layout: cleaned }
    else delete all[path]
    const keep = Object.entries(all)
      .sort((a, b) => (b[1].savedAt ?? 0) - (a[1].savedAt ?? 0))
      .slice(0, MAX_ENTRIES)
    writeFileSync(file(), JSON.stringify(Object.fromEntries(keep)))
  } catch {
    /* best effort */
  }
}
