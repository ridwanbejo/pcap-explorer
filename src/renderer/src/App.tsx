import { useEffect, useState } from 'react'
import type { DragEvent } from 'react'
import { currentLayout, handleMenuAction, openCapturePath, selectPacket, togglePlaying } from './actions'
import { EmptyState } from './components/EmptyState'
import { ErrorDialog } from './components/ErrorDialog'
import { InfoOverlay } from './components/InfoOverlay'
import { LoadingOverlay } from './components/LoadingOverlay'
import { PacketTable } from './components/PacketTable'
import { PlaybackBar } from './components/PlaybackBar'
import { Sidebar } from './components/Sidebar'
import { Scene } from './scene/Scene'
import { get, set, useStore } from './store'
import type { ViewState } from '@shared/types'

export default function App() {
  const capture = useStore((s) => s.capture)
  const loading = useStore((s) => s.loading)
  const error = useStore((s) => s.error)
  const showSidebar = useStore((s) => s.showSidebar)
  const showBottom = useStore((s) => s.showBottom)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const offMenu = window.pcapApi.onMenuAction(handleMenuAction)
    const offProgress = window.pcapApi.onProgress((p) => {
      const cur = get().loading
      if (cur) set({ loading: { ...cur, phase: p.phase, percent: p.percent } })
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && get().selectedPacket !== null) {
        selectPacket(null)
        return
      }
      if (e.code !== 'Space' || !get().capture) return
      const t = e.target
      if (t instanceof HTMLButtonElement || t instanceof HTMLSelectElement || t instanceof HTMLInputElement) return
      e.preventDefault()
      togglePlaying()
    }
    window.addEventListener('keydown', onKey)

    // remember dragged node positions and spacing for each capture file (a moment after the last change)
    let saveTimer: ReturnType<typeof setTimeout> | undefined
    const offLayout = useStore.subscribe((s, prev) => {
      if (s.capture === prev.capture && s.nodeOffsets === prev.nodeOffsets && s.spacing === prev.spacing) return
      clearTimeout(saveTimer)
      const cap = s.capture
      if (!cap) return
      saveTimer = setTimeout(() => {
        if (get().capture !== cap) return
        window.pcapApi.saveLayout(cap.filePath, cap.fileSize, currentLayout())
      }, 500)
    })

    // keep the native View menu's check marks in step with the panels that are actually visible
    const sendView = () => {
      const s = get()
      const view: ViewState = { sidebar: s.showSidebar, bottom: s.showBottom, labels: s.showLabels, autoRotate: s.autoRotate }
      window.pcapApi.setViewState(view)
    }
    sendView()
    const offView = useStore.subscribe((s, prev) => {
      if (
        s.showSidebar !== prev.showSidebar ||
        s.showBottom !== prev.showBottom ||
        s.showLabels !== prev.showLabels ||
        s.autoRotate !== prev.autoRotate
      )
        sendView()
    })
    return () => {
      offView()
      offLayout()
      clearTimeout(saveTimer)
      offMenu()
      offProgress()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const onDragOver = (e: DragEvent) => {
    e.preventDefault()
    setDragging(true)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (!file) return
    const path = window.pcapApi.pathForFile(file)
    if (path) void openCapturePath(path)
  }

  return (
    <div className="app" onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      {capture ? (
        <div className="workspace">
          <div className="center">
            <div className="viewport">
              <Scene />
              <InfoOverlay />
              {!showSidebar && (
                <button className="sidebar-reveal" title="Show the tools sidebar" onClick={() => set({ showSidebar: true })}>
                  ◂ Tools
                </button>
              )}
            </div>
            <PlaybackBar />
            {showBottom && <PacketTable />}
          </div>
          {showSidebar && <Sidebar />}
        </div>
      ) : (
        <EmptyState />
      )}
      {dragging && <div className="drop-overlay">Drop a .pcap / .pcapng file to open it</div>}
      {loading && <LoadingOverlay loading={loading} />}
      {error && <ErrorDialog message={error} />}
    </div>
  )
}
