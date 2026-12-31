// The playback clock is a plain mutable object, NOT React state: it changes every frame and must
// never trigger a React re-render. The 3D scene reads it in useFrame, the UI polls it a few times a second.

import type { CaptureResult } from '@shared/types'

/** how long (real seconds, at 1x) a packet takes to travel from source to destination */
export const FLIGHT_SECONDS = 1.6

export const clock = {
  /** playhead, in capture seconds */
  t: 0,
  playing: true,
  /** user speed multiplier */
  speed: 1,
  /** capture duration in seconds (at least 1) */
  duration: 1,
  /** capture seconds that pass per real second at 1x: short captures are slowed down, long ones sped up */
  rate: 1,
  loop: true
}

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8]

export function configureClock(capture: CaptureResult | null): void {
  const d = Math.max(1, capture?.duration ?? 1)
  clock.duration = d
  // aim for a full playback of roughly 12..40 real seconds at 1x
  clock.rate = d / Math.min(Math.max(d, 12), 40)
  clock.t = 0
  clock.playing = true
  clock.speed = 1
}

/** size of the "in flight" window, in capture seconds */
export const flightWindow = () => FLIGHT_SECONDS * clock.rate
