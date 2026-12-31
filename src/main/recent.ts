import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_RECENT = 8
const file = () => join(app.getPath('userData'), 'recent-files.json')

export function getRecent(): string[] {
  try {
    const list = JSON.parse(readFileSync(file(), 'utf8')) as unknown
    if (Array.isArray(list)) return list.filter((p): p is string => typeof p === 'string' && existsSync(p))
  } catch {
    /* no history yet */
  }
  return []
}

function save(list: string[]): void {
  try {
    writeFileSync(file(), JSON.stringify(list))
  } catch {
    /* history is best effort */
  }
}

export function addRecent(path: string): void {
  save([path, ...getRecent().filter((p) => p !== path)].slice(0, MAX_RECENT))
}

export function clearRecent(): void {
  save([])
}
