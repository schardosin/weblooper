// Practice state shared by every song type (YouTube or stems): loop region,
// looping, speed, key, saved loops and snap. Pure logic on signals — no DOM —
// with the same numbers and rules as the original app.
import { batch, computed, signal } from '@preact/signals'
import type { LoopPreset } from '../../stems/types'
import type { SnapMode, SongStructure } from '../../structure/types'
import { barAt, nudgeByUnit, sectionDisplayName, snapTime } from '../../structure/model'

/** Same key the Song Map uses (structure/song-map.ts SNAP_STORAGE_KEY). */
export const SNAP_STORAGE_KEY = 'weblooper_snap_mode'

export const MIN_LOOP = 0.2
export const RATE_MIN = 0.25
export const RATE_MAX = 2
export const RATE_STEP = 0.05
export const PITCH_LIMIT = 12
export const PRESET_MATCH = 0.3
export const PRESET_DEDUPE = 0.2

export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
export const roundRate = (r: number) => Math.round(clamp(r, RATE_MIN, RATE_MAX) * 100) / 100
const genId = () => Math.random().toString(36).slice(2, 10)

export function formatTime(totalSeconds: number, showDecimals = false): string {
  if (!isFinite(totalSeconds) || totalSeconds < 0) return '0:00'
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = Math.floor(totalSeconds % 60)
  const decimals = Math.floor((totalSeconds % 1) * 10)
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  const base = `${minutes}:${seconds.toString().padStart(2, '0')}`
  return showDecimals && decimals > 0 ? `${base}.${decimals}` : base
}

/** "83", "83.4", "1:23" or "1:23.4" → seconds. Returns NaN when unparseable. */
export function parseTime(input: string): number {
  const trimmed = input.trim()
  if (!trimmed) return NaN
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.max(0, parseFloat(trimmed))
  const match = trimmed.match(/^(\d+):(\d{1,2})(?:\.(\d))?$/)
  if (match) return parseInt(match[1], 10) * 60 + parseInt(match[2], 10) + (match[3] ? parseInt(match[3], 10) / 10 : 0)
  return NaN
}

function readSnap(): SnapMode | null {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(SNAP_STORAGE_KEY)
    return v === 'off' || v === 'beat' || v === 'bar' ? v : null
  } catch { return null }
}

export interface PracticeSessionInit {
  duration: number
  loopStart?: number
  loopEnd?: number
  isLooping?: boolean
  rate?: number
  pitch?: number
  presets?: LoopPreset[]
  structure?: SongStructure
}

export type ChangeKind = 'loop' | 'presets' | 'rate' | 'pitch' | 'snap' | 'structure'

export interface LoopSummary {
  label: string | null
  start: number
  end: number
  looping: boolean
  fullTrack: boolean
  rate: number
}

export type PracticeSession = ReturnType<typeof createPracticeSession>

export function createPracticeSession(init: PracticeSessionInit) {
  const duration = signal(Math.max(0, init.duration))
  const start0 = clamp(init.loopStart ?? 0, 0, duration.value)
  const loopStart = signal(start0)
  const loopEnd = signal(clamp(init.loopEnd ?? duration.value, Math.min(start0, duration.value), duration.value))
  const isLooping = signal(!!init.isLooping)
  const rate = signal(roundRate(init.rate ?? 1))
  const pitch = signal(Math.round(clamp(init.pitch ?? 0, -PITCH_LIMIT, PITCH_LIMIT)))
  const presets = signal<LoopPreset[]>([...(init.presets ?? [])])
  const presetSelectionCleared = signal(false)
  const structure = signal<SongStructure | undefined>(init.structure)
  const snapPref = signal<SnapMode | null>(readSnap())
  /** Section selection label from the Song Map (e.g. "Solo" or "Verse 1–Chorus 1"). */
  const sectionLabel = signal<string | null>(null)
  const version = signal(0)
  let lastChange: ChangeKind = 'loop'

  const touch = (kind: ChangeKind) => { lastChange = kind; version.value++ }

  const hasBars = computed(() => !!structure.value?.bars.length)
  /** The user's snap choice (bar by default when the song has bars). */
  const snapChoice = computed<SnapMode>(() => snapPref.value ?? (hasBars.value ? 'bar' : 'off'))
  /** Snap actually applied: off when the song has no bar grid. */
  const snap = computed<SnapMode>(() => (hasBars.value ? snapChoice.value : 'off'))

  const activePreset = computed<LoopPreset | undefined>(() => {
    if (presetSelectionCleared.value) return undefined
    const s = loopStart.value, e = loopEnd.value
    const dist = (p: LoopPreset) => Math.abs(p.start - s) + Math.abs(p.end - e)
    return presets.value
      .filter(p => Math.abs(p.start - s) < PRESET_MATCH && Math.abs(p.end - e) < PRESET_MATCH)
      .sort((a, b) => dist(a) - dist(b))[0]
  })

  const fullTrack = computed(() => loopStart.value <= 0.05 && loopEnd.value >= duration.value - 0.05)

  const loopSummary = computed<LoopSummary>(() => ({
    label: activePreset.value?.name ?? sectionLabel.value ?? null,
    start: loopStart.value,
    end: loopEnd.value,
    looping: isLooping.value,
    fullTrack: fullTrack.value,
    rate: rate.value,
  }))

  const snapT = (t: number) => (structure.value ? snapTime(t, structure.value, snap.value) : t)
  const nudgeT = (t: number, dir: 1 | -1) => {
    const s = structure.value
    if (!s || snap.value === 'off') return t + dir * 0.5
    return nudgeByUnit(t, s, snap.value, dir)
  }

  function setStart(t: number) {
    if (!isFinite(t)) return
    loopStart.value = Math.max(0, Math.min(snapT(clamp(t, 0, duration.value)), loopEnd.value - MIN_LOOP))
    touch('loop')
  }
  function setEnd(t: number) {
    if (!isFinite(t)) return
    loopEnd.value = Math.min(duration.value, Math.max(snapT(clamp(t, 0, duration.value)), loopStart.value + MIN_LOOP))
    touch('loop')
  }

  function nudge(edge: 'start' | 'end', dir: 1 | -1) {
    if (edge === 'start') {
      const next = nudgeT(loopStart.value, dir)
      loopStart.value = dir < 0 ? Math.max(0, next) : Math.min(loopEnd.value - MIN_LOOP, next)
    } else {
      const next = nudgeT(loopEnd.value, dir)
      loopEnd.value = dir < 0 ? Math.max(loopStart.value + MIN_LOOP, next) : Math.min(duration.value, next)
    }
    touch('loop')
  }

  function setLooping(on: boolean) { isLooping.value = on; touch('loop') }
  function toggleLoop() { setLooping(!isLooping.value) }

  /** Full song, looping off, no preset selected. */
  function clearLoop() {
    batch(() => {
      presetSelectionCleared.value = true
      loopStart.value = 0
      loopEnd.value = duration.value
      isLooping.value = false
      sectionLabel.value = null
    })
    touch('loop')
  }

  /** Loop an arbitrary range (Song Map section, timeline drag) with looping on. */
  function selectRange(start: number, end: number, label: string | null = null) {
    batch(() => {
      presetSelectionCleared.value = false
      const s = clamp(start, 0, duration.value)
      loopStart.value = s
      loopEnd.value = clamp(Math.max(end, s + MIN_LOOP), 0, duration.value)
      isLooping.value = true
      sectionLabel.value = label
    })
    touch('loop')
  }

  /** Move edges without snapping (timeline handle drag already snapped). */
  function setRegion(start: number, end: number) {
    batch(() => {
      loopStart.value = clamp(start, 0, duration.value)
      loopEnd.value = clamp(Math.max(end, loopStart.value + MIN_LOOP), 0, duration.value)
    })
    touch('loop')
  }

  function loadPreset(p: LoopPreset) {
    batch(() => {
      presetSelectionCleared.value = false
      loopStart.value = clamp(p.start, 0, duration.value)
      loopEnd.value = clamp(p.end, 0, duration.value)
      isLooping.value = true
    })
    touch('loop')
  }

  function defaultPresetName() {
    return `Loop ${formatTime(loopStart.value)}–${formatTime(loopEnd.value)}`
  }

  /** Save the current region (replacing any saved loop within ±0.2 s) at the top. */
  function savePreset(name: string): LoopPreset | null {
    const trimmed = name.trim()
    if (!trimmed) return null
    const preset: LoopPreset = { id: genId(), name: trimmed, start: loopStart.value, end: loopEnd.value }
    batch(() => {
      presets.value = [preset, ...presets.value.filter(p => !(Math.abs(p.start - preset.start) < PRESET_DEDUPE && Math.abs(p.end - preset.end) < PRESET_DEDUPE))]
      presetSelectionCleared.value = false
    })
    touch('presets')
    return preset
  }

  function renamePreset(id: string, name: string) {
    const trimmed = name.trim()
    if (!trimmed) return
    presets.value = presets.value.map(p => (p.id === id ? { ...p, name: trimmed } : p))
    touch('presets')
  }

  function deletePreset(id: string) {
    presets.value = presets.value.filter(p => p.id !== id)
    touch('presets')
  }

  /** One saved loop per section ("Chorus 2 · bars 21–24"), skipping existing ranges. */
  function saveSectionPresets(): number {
    const s = structure.value
    if (!s?.sections.length) return 0
    const added: LoopPreset[] = []
    for (const sec of s.sections) {
      const exists = [...presets.value, ...added].some(p => Math.abs(p.start - sec.start) < PRESET_DEDUPE && Math.abs(p.end - sec.end) < PRESET_DEDUPE)
      if (exists) continue
      added.push({ id: genId(), name: `${sectionDisplayName(sec, false, s.sections)} · bars ${sec.startBar}–${sec.endBar}`, start: sec.start, end: sec.end })
    }
    if (!added.length) return 0
    presets.value = [...presets.value, ...added]
    touch('presets')
    return added.length
  }

  function setRate(r: number) {
    if (!isFinite(r)) return
    rate.value = roundRate(r)
    touch('rate')
  }
  function stepRate(dir: 1 | -1) { setRate(rate.value + dir * RATE_STEP) }

  function setPitch(n: number) {
    if (!isFinite(n)) return
    pitch.value = Math.round(clamp(n, -PITCH_LIMIT, PITCH_LIMIT))
    touch('pitch')
  }

  function setSnap(m: SnapMode) {
    snapPref.value = m
    try { localStorage.setItem(SNAP_STORAGE_KEY, m) } catch {}
    touch('snap')
  }

  function setStructure(s: SongStructure | undefined) {
    structure.value = s
    touch('structure')
  }

  function setDuration(d: number) {
    if (!(d > 0)) return
    batch(() => {
      const wasFull = loopEnd.value >= duration.value - 0.05 || loopEnd.value <= 0
      duration.value = d
      if (wasFull || loopEnd.value > d) loopEnd.value = d
      if (loopStart.value > d - MIN_LOOP) loopStart.value = Math.max(0, d - MIN_LOOP)
    })
    touch('loop')
  }

  function nudgeLabels(): { dec: string; inc: string; decTitle: (edge: string) => string; incTitle: (edge: string) => string } {
    const m = snap.value
    const unit = m === 'bar' ? 'bar' : m === 'beat' ? 'beat' : ''
    return {
      dec: unit ? `−1 ${unit}` : '−0.5 s',
      inc: unit ? `+1 ${unit}` : '+0.5 s',
      decTitle: edge => (unit ? `Move ${edge} back one ${unit}` : `Move ${edge} back 0.5 s`),
      incTitle: edge => (unit ? `Move ${edge} forward one ${unit}` : `Move ${edge} forward 0.5 s`),
    }
  }

  /** "bars 21–24" for a range, or '' when the song has no bars. */
  function barRangeText(start = loopStart.value, end = loopEnd.value) {
    const s = structure.value
    if (!s?.bars.length) return ''
    const a = barAt(start + 0.01, s)
    const b = barAt(Math.max(start, end - 0.01), s)
    if (!a || !b) return ''
    return `bars ${Math.max(1, a.bar)}–${Math.max(1, b.bar)}`
  }

  return {
    duration, loopStart, loopEnd, isLooping, rate, pitch, presets, presetSelectionCleared,
    structure, snap, snapChoice, sectionLabel, version, activePreset, fullTrack, loopSummary,
    get lastChange() { return lastChange },
    snapT,
    setStart, setEnd,
    setStartAt: (now: number) => setStart(now),
    setEndAt: (now: number) => setEnd(now),
    nudge, setLooping, toggleLoop, clearLoop, selectRange, setRegion,
    loadPreset, savePreset, renamePreset, deletePreset, saveSectionPresets, defaultPresetName,
    setRate, stepRate, setPitch, setSnap, setStructure, setDuration, nudgeLabels, barRangeText,
  }
}
