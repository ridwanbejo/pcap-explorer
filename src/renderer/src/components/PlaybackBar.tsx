import { useEffect, useState } from 'react'
import { restart, setSpeed, togglePlaying } from '../actions'
import { clock, SPEEDS } from '../playback'
import { set, useStore } from '../store'

export function PlaybackBar() {
  const playing = useStore((s) => s.playing)
  const speed = useStore((s) => s.speed)
  const showBottom = useStore((s) => s.showBottom)
  useStore((s) => s.capture) // re-render (slider range) when another capture is opened
  const [t, setT] = useState(0)

  // the clock is mutated every frame outside React; sample it a few times a second for the slider
  useEffect(() => {
    const id = window.setInterval(() => setT(Math.min(clock.t, clock.duration)), 100)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div className="playback">
      <button className="icon-btn" title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={togglePlaying}>
        {playing ? '⏸' : '▶'}
      </button>
      <button className="icon-btn" title="Restart" onClick={restart}>
        ⏮
      </button>
      <input
        className="scrubber"
        type="range"
        min={0}
        max={clock.duration}
        step={clock.duration / 1000}
        value={t}
        aria-label="Playback position"
        onChange={(e) => {
          const v = Number(e.target.value)
          clock.t = v
          setT(v)
        }}
      />
      <span className="time">
        {t.toFixed(2)} / {clock.duration.toFixed(2)} s
      </span>
      <label className="speed">
        Speed
        <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </label>
      {!showBottom && (
        <button className="link-btn" title="Show packet table" onClick={() => set({ showBottom: true })}>
          Packets ▴
        </button>
      )}
    </div>
  )
}
