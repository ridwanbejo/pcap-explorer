import { app, Menu, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { basename } from 'node:path'
import type { MenuAction, ViewState } from '../shared/types.ts'

export interface MenuDeps {
  send(action: MenuAction): void
  /** a capture is currently open */
  loaded: boolean
  /** current visibility of panels, shown as check marks */
  view: ViewState
  recent: string[]
  onClearRecent(): void
}

export function buildMenu(d: MenuDeps): Menu {
  const isMac = process.platform === 'darwin'
  const act = (type: MenuAction['type']) => () => d.send({ type })

  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' }
    ]
  }

  const recentItems: MenuItemConstructorOptions[] = d.recent.length
    ? [
        ...d.recent.map(
          (p): MenuItemConstructorOptions => ({
            label: basename(p),
            sublabel: p,
            click: () => d.send({ type: 'open-path', path: p })
          })
        ),
        { type: 'separator' },
        { label: 'Clear Menu', click: d.onClearRecent }
      ]
    : [{ label: 'No Recent Files', enabled: false }]

  const fileMenu: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      { label: 'Open PCAP…', accelerator: 'CmdOrCtrl+O', click: act('open') },
      { label: 'Open Recent', submenu: recentItems },
      { type: 'separator' },
      {
        label: 'Export Packet Table as CSV…',
        accelerator: 'CmdOrCtrl+E',
        enabled: d.loaded,
        click: act('export-csv')
      },
      { label: 'Close Capture', accelerator: 'CmdOrCtrl+Shift+W', enabled: d.loaded, click: act('close-capture') },
      ...(isMac ? [] : ([{ type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[]))
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      {
        label: 'Show Tools Sidebar',
        type: 'checkbox',
        checked: d.view.sidebar,
        accelerator: 'CmdOrCtrl+Shift+B',
        enabled: d.loaded,
        click: act('toggle-sidebar')
      },
      {
        label: 'Show Packet Table',
        type: 'checkbox',
        checked: d.view.bottom,
        accelerator: 'CmdOrCtrl+J',
        enabled: d.loaded,
        click: act('toggle-bottom')
      },
      {
        label: 'Maximize / Restore Packet Table',
        accelerator: 'CmdOrCtrl+Shift+J',
        enabled: d.loaded,
        click: act('toggle-bottom-maximize')
      },
      {
        label: 'Show Node Labels',
        type: 'checkbox',
        checked: d.view.labels,
        accelerator: 'CmdOrCtrl+L',
        enabled: d.loaded,
        click: act('toggle-labels')
      },
      { type: 'separator' },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', enabled: d.loaded, click: act('zoom-in') },
      // Cmd/Ctrl + "=" is what most keyboards send for "+", keep it working but hidden
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', visible: false, enabled: d.loaded, click: act('zoom-in') },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', enabled: d.loaded, click: act('zoom-out') },
      { label: 'Reset View', accelerator: 'CmdOrCtrl+0', enabled: d.loaded, click: act('reset-view') },
      {
        label: 'Auto-Rotate',
        type: 'checkbox',
        checked: d.view.autoRotate,
        accelerator: 'CmdOrCtrl+Shift+R',
        enabled: d.loaded,
        click: act('toggle-auto-rotate')
      },
      { type: 'separator' },
      { label: 'Increase Node Spacing', accelerator: 'CmdOrCtrl+Alt+Up', enabled: d.loaded, click: act('spacing-up') },
      { label: 'Decrease Node Spacing', accelerator: 'CmdOrCtrl+Alt+Down', enabled: d.loaded, click: act('spacing-down') },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      { role: 'toggleDevTools' }
    ]
  }

  const playbackMenu: MenuItemConstructorOptions = {
    label: 'Playback',
    submenu: [
      { label: 'Play / Pause', accelerator: 'CmdOrCtrl+P', enabled: d.loaded, click: act('play-pause') },
      { label: 'Restart', accelerator: 'CmdOrCtrl+Shift+P', enabled: d.loaded, click: act('restart') },
      { type: 'separator' },
      { label: 'Faster', accelerator: 'CmdOrCtrl+Alt+Right', enabled: d.loaded, click: act('speed-up') },
      { label: 'Slower', accelerator: 'CmdOrCtrl+Alt+Left', enabled: d.loaded, click: act('speed-down') }
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    role: 'help',
    submenu: [
      ...(isMac ? [] : ([{ role: 'about' }, { type: 'separator' }] as MenuItemConstructorOptions[])),
      {
        label: 'Wireshark Documentation',
        click: () => void shell.openExternal('https://www.wireshark.org/docs/')
      },
      {
        label: 'About the pcap Format',
        click: () => void shell.openExternal('https://wiki.wireshark.org/Development/LibpcapFileFormat')
      }
    ]
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [appMenu] : []),
    fileMenu,
    // without an Edit menu macOS has no Copy / Paste / Select All shortcuts
    { role: 'editMenu' },
    viewMenu,
    playbackMenu,
    { role: 'windowMenu' },
    helpMenu
  ]
  return Menu.buildFromTemplate(template)
}
