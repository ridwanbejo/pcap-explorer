import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LoadProgress, MenuAction, SavedLayout, ViewState } from '../shared/types.ts'
import { loadLayout, saveLayout } from './layouts.ts'
import { buildMenu } from './menu.ts'
import { buildPacketDetail, loadCapture } from './pcap/index.ts'
import type { PacketLoc } from './pcap/index.ts'
import { addRecent, clearRecent, getRecent } from './recent.ts'

const MAX_FILE_BYTES = 1.5 * 1024 * 1024 * 1024

app.setName('Pcap Explorer')
app.setAboutPanelOptions({
  applicationName: 'Pcap Explorer',
  applicationVersion: app.getVersion(),
  copyright: '',
  credits: 'Pcap Explorer is built with:\n\n- Typescript\n- Three.js\n- React-Three-Fiber\n- Electron'
})

let mainWindow: BrowserWindow | null = null
let captureLoaded = false
let view: ViewState = { sidebar: true, bottom: true, labels: true, autoRotate: false }
/** the capture currently open: lets the detail view re-read a packet's bytes from the file */
let session: { filePath: string; locs: PacketLoc[] } | null = null

function send(action: MenuAction): void {
  const win = BrowserWindow.getFocusedWindow() ?? mainWindow
  win?.webContents.send('menu:action', action)
}

function refreshMenu(): void {
  Menu.setApplicationMenu(
    buildMenu({
      send,
      loaded: captureLoaded,
      view,
      recent: getRecent(),
      onClearRecent: () => {
        clearRecent()
        refreshMenu()
      }
    })
  )
}

function createWindow(): void {
  const preloadCjs = join(__dirname, '../preload/index.js')
  const preload = existsSync(preloadCjs) ? preloadCjs : join(__dirname, '../preload/index.mjs')

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: 'Pcap Explorer',
    backgroundColor: '#0b1020',
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  // Electron has no right-click menu of its own: give text the usual Copy / Paste / Select All.
  // Not over the 3D view, where the right mouse button pans the camera.
  win.webContents.on('context-menu', (_e, params) => {
    if (params.mediaType === 'canvas') return
    const items: MenuItemConstructorOptions[] = params.isEditable
      ? [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' }
        ]
      : [{ role: 'copy' }, { role: 'selectAll' }]
    Menu.buildFromTemplate(items).popup({ window: win })
  })

  // never navigate away from the app (e.g. when a file is dropped outside the drop zone)
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

// ---------------------------------------------------------------- IPC

ipcMain.handle('dialog:open', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
  const options = {
    title: 'Open packet capture',
    properties: ['openFile' as const],
    filters: [
      { name: 'Packet captures', extensions: ['pcap', 'pcapng', 'cap'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
})

ipcMain.handle('pcap:load', async (event, filePath: string) => {
  const report = (p: LoadProgress) => {
    if (!event.sender.isDestroyed()) event.sender.send('pcap:progress', p)
  }
  report({ phase: 'reading', percent: 0 })

  const info = await stat(filePath)
  if (!info.isFile()) throw new Error('That path is not a file.')
  if (info.size > MAX_FILE_BYTES) {
    throw new Error('This file is larger than 1.5 GB, which is the limit of this first version.')
  }

  const buf = await readFile(filePath)
  report({ phase: 'reading', percent: 10 })

  const loaded = await loadCapture(buf, { fileName: basename(filePath), filePath, fileSize: info.size }, report)
  session = { filePath, locs: loaded.locs }
  addRecent(filePath)
  refreshMenu()
  return loaded.result
})

ipcMain.handle('pcap:packet', async (_event, no: number) => {
  if (!session) throw new Error('No capture is open.')
  const loc = session.locs[no - 1]
  if (!loc) throw new Error(`Packet ${no} was not found.`)
  const fh = await open(session.filePath, 'r')
  try {
    const buf = Buffer.alloc(loc.capLen)
    const { bytesRead } = await fh.read(buf, 0, loc.capLen, loc.offset)
    return buildPacketDetail(no, loc, buf.subarray(0, bytesRead))
  } catch (e) {
    throw new Error(`Could not re-read the packet from the file: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await fh.close()
  }
})

ipcMain.handle('layout:load', (_event, path: string, size: number) =>
  typeof path === 'string' && typeof size === 'number' ? loadLayout(path, size) : null
)

ipcMain.on('layout:save', (_event, path: string, size: number, layout: SavedLayout | null) => {
  if (typeof path === 'string' && typeof size === 'number') saveLayout(path, size, layout)
})

ipcMain.handle('export:csv', async (event, defaultName: string, content: string) => {
  if (typeof content !== 'string') throw new Error('Nothing to export')
  // the suggested name only; the person picks the real location in the save dialog
  const safe = basename(String(defaultName)).replace(/[^\p{L}\p{N} ._-]/gu, '_') || 'packets.csv'
  const win = BrowserWindow.fromWebContents(event.sender)
  const options = {
    title: 'Export packet table as CSV',
    defaultPath: join(app.getPath('downloads'), safe),
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  // a byte-order mark makes Excel read the file as UTF-8
  await writeFile(result.filePath, '\ufeff' + content, 'utf8')
  return result.filePath
})

ipcMain.on('app:view-state', (_event, v: ViewState) => {
  view = v
  refreshMenu()
})

ipcMain.on('app:capture-loaded', (_event, loaded: boolean) => {
  captureLoaded = !!loaded
  if (!captureLoaded) session = null
  refreshMenu()
})

// ---------------------------------------------------------------- lifecycle

void app.whenReady().then(() => {
  refreshMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
