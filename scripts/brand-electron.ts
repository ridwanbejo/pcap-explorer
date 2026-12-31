// macOS shows the name stored inside the Electron binary (Info.plist) in the menu bar, the Dock and the
// About window while you run `npm run dev`; app.setName() cannot change that. This renames the development
// copy of Electron.app to "Pcap Explorer". A packaged app gets its own name from the packager instead.
//
// Safe by design: it only touches node_modules, does nothing on other systems or when already renamed,
// keeps a backup, and puts the original back if the re-signed app does not verify. It never stops `npm run dev`.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const NAME = 'Pcap Explorer'
const appDir = join(process.cwd(), 'node_modules', 'electron', 'dist', 'Electron.app')
const plist = join(appDir, 'Contents', 'Info.plist')

function main(): void {
  if (process.platform !== 'darwin' || !existsSync(plist)) return

  const original = readFileSync(plist, 'utf8')
  let text = original
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    text = text.replace(new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`), `$1${NAME}$2`)
  }
  if (text === original) return // already renamed (or an unexpected file): nothing to do

  const backup = plist + '.original'
  if (!existsSync(backup)) copyFileSync(plist, backup)
  writeFileSync(plist, text)

  try {
    // changing Info.plist breaks the app's signature, and Apple Silicon refuses to start an invalid one
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appDir], { stdio: 'ignore' })
    execFileSync('codesign', ['--verify', '--deep', '--strict', appDir], { stdio: 'ignore' })
    console.log(`[brand-electron] development app renamed to "${NAME}"`)
  } catch {
    copyFileSync(backup, plist)
    try {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', appDir], { stdio: 'ignore' })
    } catch {
      /* leave it as it was */
    }
    console.log('[brand-electron] could not rename the development app, left it unchanged')
  }
}

try {
  main()
} catch (e) {
  console.log('[brand-electron] skipped:', e instanceof Error ? e.message : e)
}
