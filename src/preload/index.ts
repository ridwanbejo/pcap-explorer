import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { LoadProgress, MenuAction, PcapApi } from '../shared/types.ts'

const api: PcapApi = {
  openDialog: () => ipcRenderer.invoke('dialog:open'),
  loadPcap: (path) => ipcRenderer.invoke('pcap:load', path),
  getPacketDetail: (no) => ipcRenderer.invoke('pcap:packet', no),
  pathForFile: (file) => webUtils.getPathForFile(file),
  setCaptureLoaded: (loaded) => ipcRenderer.send('app:capture-loaded', loaded),
  setViewState: (view) => ipcRenderer.send('app:view-state', view),
  loadLayout: (path, size) => ipcRenderer.invoke('layout:load', path, size),
  saveLayout: (path, size, layout) => ipcRenderer.send('layout:save', path, size, layout),
  exportCsv: (defaultName, content) => ipcRenderer.invoke('export:csv', defaultName, content),
  onProgress: (cb) => {
    const handler = (_e: IpcRendererEvent, p: LoadProgress) => cb(p)
    ipcRenderer.on('pcap:progress', handler)
    return () => ipcRenderer.removeListener('pcap:progress', handler)
  },
  onMenuAction: (cb) => {
    const handler = (_e: IpcRendererEvent, a: MenuAction) => cb(a)
    ipcRenderer.on('menu:action', handler)
    return () => ipcRenderer.removeListener('menu:action', handler)
  }
}

contextBridge.exposeInMainWorld('pcapApi', api)
