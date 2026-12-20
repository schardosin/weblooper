/**
 * 3D tab highway for the Tabs page, drawn by fretfall's `drawHighway`
 * (@fretfall/player, MIT © Angelo Dini). The caller owns the clock: it passes
 * the current tab-score time (from the stem time via the sync points); this
 * module only draws, on animation frames, while it is visible and active.
 */
import { drawHighway } from '@fretfall/player/highway.js'
import { DEFAULT_STYLE, theme as fretfallTheme } from '@fretfall/player/themes.js'

export const TAB_DISPLAYS = ['3d', '2d'] as const
export type TabDisplay = (typeof TAB_DISPLAYS)[number]

export const NOTE_SPEEDS = { slower: 0.75, normal: 1, faster: 1.35 } as const
export type NoteSpeed = keyof typeof NOTE_SPEEDS
export const NOTE_SPEED_LABELS: Record<NoteSpeed, string> = { slower: 'Slower', normal: 'Normal', faster: 'Faster' }

export const DISPLAY_KEY = 'weblooper_tab_display'
export const SPEED_KEY = 'weblooper_tab_note_speed'

export function loadDisplay(): TabDisplay {
  try {
    const v = localStorage.getItem(DISPLAY_KEY)
    return v === '2d' ? '2d' : '3d'
  } catch { return '3d' }
}
export function saveDisplay(d: TabDisplay) { try { localStorage.setItem(DISPLAY_KEY, d) } catch {} }
export function loadNoteSpeed(): NoteSpeed {
  try {
    const v = localStorage.getItem(SPEED_KEY)
    return v && v in NOTE_SPEEDS ? (v as NoteSpeed) : 'normal'
  } catch { return 'normal' }
}
export function saveNoteSpeed(s: NoteSpeed) { try { localStorage.setItem(SPEED_KEY, s) } catch {} }

/** weblooper's own fonts: nothing is fetched from Google Fonts. */
const SYS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

/** fretfall's default view settings (player.js VIEW_START + settings, v0.5.0). */
const VIEW_DEFAULTS = {
  guides: true,
  fretNumbers: 0.5,
  noteLines: 0.5,
  notes3d: true,
  frames: 'gradient',
  repeatMarks: 'frame',
  markings: 'black',
  stringOrder: 'low',
  headstock: 'inline',
  tabMarks: 'all',
  viewAngle: 30,
  sideAngle: 5,
  drawDistance: 1,
  fretWidth: 1,
  boardHeight: 1,
  fill: false,
}

export function buildTheme(speed: NoteSpeed) {
  return { ...fretfallTheme(DEFAULT_STYLE), num: SYS, ui: SYS, lyric: SYS, ...VIEW_DEFAULTS, noteSpeed: NOTE_SPEEDS[speed] }
}

export interface HighwayHandle {
  setModel(arr: any | null): void
  setTabTime(sec: number, playing: boolean): void
  setNoteSpeed(s: NoteSpeed): void
  setActive(on: boolean): void
  getFrames(): number
  destroy(): void
}

export function mountHighway(host: HTMLElement, speed: NoteSpeed = 'normal'): HighwayHandle | null {
  const canvas = document.createElement('canvas')
  canvas.className = 'tab-highway-canvas'
  canvas.setAttribute('aria-label', '3D tab highway')
  canvas.setAttribute('role', 'img')
  if (!canvas.getContext('2d')) return null
  host.appendChild(canvas)

  let arr: any | null = null
  let cam: Record<string, any> = {}
  let theme = buildTheme(speed)
  let tabSec = 0
  let playing = false
  let active = false
  let dirtyUntil = 0
  let frames = 0
  let raf = 0
  let destroyed = false

  const canDraw = () => active && !!arr && host.clientWidth > 0 && host.clientHeight > 0 && !document.hidden

  function frame() {
    raf = 0
    if (destroyed || !canDraw()) return
    try {
      drawHighway(canvas, arr, tabSec, theme, cam)
      frames++
    } catch (e) {
      console.warn('[tabs] 3D highway draw failed', e)
      return
    }
    if (playing || performance.now() <= dirtyUntil) raf = requestAnimationFrame(frame)
  }
  function wake() {
    dirtyUntil = performance.now() + 700
    if (!raf && canDraw()) raf = requestAnimationFrame(frame)
  }

  const resize = new ResizeObserver(() => wake())
  resize.observe(host)
  const onVisibility = () => wake()
  document.addEventListener('visibilitychange', onVisibility)

  return {
    setModel(next) {
      arr = next
      cam = {}
      if (!arr) {
        const g = canvas.getContext('2d')
        g?.clearRect(0, 0, canvas.width, canvas.height)
      }
      wake()
    },
    setTabTime(sec, isPlaying) {
      const changed = sec !== tabSec || isPlaying !== playing
      tabSec = sec
      playing = isPlaying
      if (changed) wake()
    },
    setNoteSpeed(s) {
      theme = buildTheme(s)
      wake()
    },
    setActive(on) {
      if (on === active) return
      active = on
      if (on) wake()
      else if (raf) { cancelAnimationFrame(raf); raf = 0 }
    },
    getFrames: () => frames,
    destroy() {
      destroyed = true
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      resize.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.remove()
    },
  }
}
