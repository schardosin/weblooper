/**
 * Pure helpers for SongStructure: conversion from All-In-One output, snapping,
 * bar/section lookup, range selection and nudging. No DOM, no side effects.
 */

import {
  SECTION_LABELS,
  STRUCTURE_SOURCES,
  type AllInOneRaw,
  type SectionLabel,
  type SnapMode,
  type SongBar,
  type SongBeat,
  type SongSection,
  type SongStructure,
  type StructureSource,
} from './types'

const EPS = 1e-3
/** Nudge size (seconds) when snapping is off or no grid is available. */
export const DEFAULT_NUDGE_SECONDS = 0.5

const DROPPED_SEGMENT_LABELS = new Set(['start', 'end', 'silence'])

const LABEL_ALIASES: Record<string, SectionLabel> = {
  prechorus: 'pre-chorus',
  'pre chorus': 'pre-chorus',
  pre_chorus: 'pre-chorus',
  instrumental: 'inst',
  interlude: 'inst',
}

const FULL_NAMES: Record<SectionLabel, string> = {
  intro: 'Intro',
  verse: 'Verse',
  'pre-chorus': 'Pre-Chorus',
  chorus: 'Chorus',
  bridge: 'Bridge',
  solo: 'Solo',
  inst: 'Inst',
  break: 'Break',
  outro: 'Outro',
}

const COMPACT_NAMES: Record<SectionLabel, string> = {
  intro: 'I',
  verse: 'V',
  'pre-chorus': 'PC',
  chorus: 'C',
  bridge: 'B',
  solo: 'S',
  inst: 'Ins',
  break: 'Br',
  outro: 'O',
}

/** Labels that always show their ordinal (Verse 1, Chorus 1…). */
const ALWAYS_NUMBERED = new Set<SectionLabel>(['verse', 'pre-chorus', 'chorus'])

function isFiniteNumber(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x)
}

function clamp(t: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, t))
}

/** Normalise any label string to a known SectionLabel (unknown → 'inst'). */
export function normalizeSectionLabel(raw: string): SectionLabel {
  const l = String(raw ?? '').trim().toLowerCase()
  if ((SECTION_LABELS as readonly string[]).includes(l)) return l as SectionLabel
  if (l in LABEL_ALIASES) return LABEL_ALIASES[l]
  return 'inst'
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Index of the value in a sorted array nearest to t (-1 if empty). */
function nearestIndex(sorted: number[], t: number): number {
  if (!sorted.length) return -1
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < sorted.length; i++) {
    const d = Math.abs(sorted[i] - t)
    if (d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

/** Bar boundaries: every bar start plus the final bar end. */
function barBoundaries(s: SongStructure): number[] {
  if (!s.bars.length) return []
  return [...s.bars.map(b => b.start), s.bars[s.bars.length - 1].end]
}

/**
 * Convert raw All-In-One output into a SongStructure.
 * - drops start/end/silence segments, maps unknown labels to 'inst'
 * - numbers repeated labels (Chorus 1, Chorus 2)
 * - builds bars between consecutive downbeats; the last bar ends at `duration`
 * - beatsPerBar = most common number of beats per bar (default 4)
 */
export function fromAllInOne(
  raw: AllInOneRaw,
  duration: number,
  source: StructureSource = 'allin1',
): SongStructure {
  const beatTimes = (raw.beats ?? []).filter(isFiniteNumber).slice().sort((a, b) => a - b)
  let downbeats = (raw.downbeats ?? []).filter(isFiniteNumber).slice().sort((a, b) => a - b)
  const positions = raw.beat_positions ?? []

  if (!downbeats.length && positions.length === beatTimes.length) {
    downbeats = beatTimes.filter((_, i) => positions[i] === 1)
  }
  downbeats = downbeats.filter(t => t < duration - EPS)

  // Bars between consecutive downbeats; the last bar ends at duration.
  const bars: SongBar[] = downbeats.map((start, i) => ({
    index: i + 1,
    start,
    end: i + 1 < downbeats.length ? downbeats[i + 1] : Math.max(start, duration),
  }))

  // Beats with position-in-bar.
  const beats: SongBeat[] = beatTimes.map((t, i) => {
    let posInBar: number
    if (positions.length === beatTimes.length && isFiniteNumber(positions[i]) && positions[i] >= 1) {
      posInBar = Math.round(positions[i])
    } else {
      const bar = [...bars].reverse().find(b => b.start <= t + EPS)
      posInBar = bar
        ? beatTimes.filter(bt => bt >= bar.start - EPS && bt <= t + EPS).length
        : 1
    }
    return { t, posInBar }
  })

  // Most common beats-per-bar (only full bars between two downbeats).
  const counts = new Map<number, number>()
  const fullBars = bars.length > 1 ? bars.slice(0, -1) : bars
  for (const bar of fullBars) {
    const n = beatTimes.filter(t => t >= bar.start - EPS && t < bar.end - EPS).length
    if (n > 0) counts.set(n, (counts.get(n) ?? 0) + 1)
  }
  let beatsPerBar = 4
  let bestCount = 0
  for (const [n, c] of counts) {
    if (c > bestCount || (c === bestCount && n === 4)) {
      beatsPerBar = n
      bestCount = c
    }
  }

  // BPM: provided value, else from median beat interval.
  let bpm = isFiniteNumber(raw.bpm) && raw.bpm > 0 ? raw.bpm : 0
  if (!bpm && beatTimes.length > 1) {
    const intervals = beatTimes.slice(1).map((t, i) => t - beatTimes[i])
    const m = median(intervals)
    bpm = m > 0 ? Math.round((60 / m) * 10) / 10 : 0
  }

  // Sections.
  const boundaries = bars.length ? [...bars.map(b => b.start), bars[bars.length - 1].end] : []
  const ordinals = new Map<SectionLabel, number>()
  const sections: SongSection[] = []
  const segs = (raw.segments ?? [])
    .filter(seg => seg && isFiniteNumber(seg.start) && isFiniteNumber(seg.end))
    .filter(seg => !DROPPED_SEGMENT_LABELS.has(String(seg.label ?? '').trim().toLowerCase()))
    .slice()
    .sort((a, b) => a.start - b.start)
  for (const seg of segs) {
    const start = clamp(seg.start, 0, duration)
    const end = clamp(seg.end, 0, duration)
    if (end - start <= EPS) continue
    const label = normalizeSectionLabel(seg.label)
    const ordinal = (ordinals.get(label) ?? 0) + 1
    ordinals.set(label, ordinal)
    let startBar = 0
    let endBar = 0
    if (boundaries.length) {
      const si = Math.min(nearestIndex(boundaries, start), bars.length - 1)
      const ei = nearestIndex(boundaries, end)
      startBar = si + 1
      endBar = Math.max(startBar, ei)
    }
    sections.push({ id: `${label}-${ordinal}`, label, ordinal, start, end, startBar, endBar })
  }

  return {
    version: 1,
    bpm,
    beatsPerBar,
    beats,
    bars,
    sections,
    source,
    duration,
  }
}

/**
 * Human label for a section: 'Verse 1' / 'V1'. Labels other than verse,
 * pre-chorus and chorus only show an ordinal when it is greater than 1
 * (e.g. 'Solo', 'Solo 2'), unless `all` shows the label repeats.
 */
export function sectionDisplayName(s: SongSection, compact = false, all?: SongSection[]): string {
  const base = compact ? COMPACT_NAMES[s.label] : FULL_NAMES[s.label]
  const repeats = all ? all.filter(x => x.label === s.label).length > 1 : false
  const numbered = ALWAYS_NUMBERED.has(s.label) || s.ordinal > 1 || repeats
  if (!numbered) return base
  return compact ? `${base}${s.ordinal}` : `${base} ${s.ordinal}`
}

/** Snap a time to the nearest beat or bar boundary. 'off' returns t unchanged. */
export function snapTime(t: number, s: SongStructure, mode: SnapMode): number {
  if (mode === 'off') return t
  const grid = mode === 'bar' ? barBoundaries(s) : s.beats.map(b => b.t)
  const i = nearestIndex(grid, t)
  if (i < 0) return t
  return clamp(grid[i], 0, s.duration)
}

/**
 * Musical position at time t: 1-based bar and 1-based beat within the bar.
 * Before the first downbeat returns bar 0 (pickup). Null when there are no bars.
 */
export function barAt(t: number, s: SongStructure): { bar: number; beat: number } | null {
  if (!s.bars.length) return null
  let bar: SongBar | null = null
  for (const b of s.bars) {
    if (b.start <= t + EPS) bar = b
    else break
  }
  if (!bar) {
    const n = s.beats.filter(b => b.t <= t + EPS).length
    return { bar: 0, beat: Math.max(1, n) }
  }
  const startT = bar.start
  const n = s.beats.filter(b => b.t >= startT - EPS && b.t <= t + EPS).length
  return { bar: bar.index, beat: Math.max(1, n) }
}

/** Section containing t (the last section also includes its end). */
export function sectionAt(t: number, s: SongStructure): SongSection | null {
  const secs = s.sections
  for (let i = 0; i < secs.length; i++) {
    const sec = secs[i]
    const last = i === secs.length - 1
    if (t >= sec.start - EPS && (t < sec.end - EPS || (last && t <= sec.end + EPS))) return sec
  }
  return null
}

/** Contiguous section range between two section ids, regardless of click order. */
export function sectionRange(
  s: SongStructure,
  fromId: string,
  toId: string,
): { start: number; end: number; ids: string[] } | null {
  const a = s.sections.findIndex(x => x.id === fromId)
  const b = s.sections.findIndex(x => x.id === toId)
  if (a < 0 || b < 0) return null
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const slice = s.sections.slice(lo, hi + 1)
  return { start: slice[0].start, end: slice[slice.length - 1].end, ids: slice.map(x => x.id) }
}

/**
 * Next (dir=1) section starting after t, or previous (dir=-1) section
 * starting before t. Null when there is none.
 */
export function neighborSection(s: SongStructure, t: number, dir: 1 | -1): SongSection | null {
  if (dir > 0) return s.sections.find(x => x.start > t + EPS) ?? null
  for (let i = s.sections.length - 1; i >= 0; i--) {
    if (s.sections[i].start < t - EPS) return s.sections[i]
  }
  return null
}

/**
 * Move t by one unit: ±1 bar, ±1 beat, or ±DEFAULT_NUDGE_SECONDS when snapping
 * is off (or no grid exists). Off-grid times move to the adjacent grid line.
 * The result is clamped to [0, duration].
 */
export function nudgeByUnit(t: number, s: SongStructure, mode: SnapMode, dir: 1 | -1): number {
  const grid = mode === 'bar' ? barBoundaries(s) : mode === 'beat' ? s.beats.map(b => b.t) : []
  if (!grid.length) return clamp(t + dir * DEFAULT_NUDGE_SECONDS, 0, s.duration)
  let target: number | undefined
  if (dir > 0) target = grid.find(g => g > t + EPS)
  else {
    for (let i = grid.length - 1; i >= 0; i--) {
      if (grid[i] < t - EPS) {
        target = grid[i]
        break
      }
    }
  }
  if (target === undefined) target = dir > 0 ? s.duration : 0
  return clamp(target, 0, s.duration)
}

/**
 * Snap section edges onto the nearest bar line (within half a bar), so the
 * section strip, bar ruler and section loops line up exactly. Contiguous
 * sections stay contiguous; sections that would collapse keep their times.
 */
export function alignSectionsToBars(s: SongStructure): SongStructure {
  const grid = barBoundaries(s)
  if (grid.length < 2 || !s.sections.length) return s
  const snap = (t: number) => {
    const i = nearestIndex(grid, t)
    const barLen = (grid[Math.min(i + 1, grid.length - 1)] - grid[Math.max(i - 1, 0)]) / 2 || Infinity
    return Math.abs(grid[i] - t) <= barLen / 2 ? { t: grid[i], idx: i } : { t, idx: -1 }
  }
  const sections = s.sections.map(sec => {
    const a = snap(sec.start)
    const b = snap(sec.end)
    if (b.t - a.t <= EPS) return sec
    return {
      ...sec,
      start: a.t,
      end: b.t,
      startBar: a.idx >= 0 ? Math.min(a.idx + 1, s.bars.length) : sec.startBar,
      endBar: b.idx >= 0 ? Math.max(a.idx >= 0 ? a.idx + 1 : sec.startBar, b.idx) : sec.endBar,
    }
  })
  return { ...s, sections }
}

/** Runtime guard for SongStructure data coming from Drive or localStorage. */
export function isValidStructure(x: unknown): x is SongStructure {
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  if (s.version !== 1) return false
  if (!isFiniteNumber(s.bpm) || s.bpm < 0) return false
  if (!isFiniteNumber(s.beatsPerBar) || !Number.isInteger(s.beatsPerBar) || s.beatsPerBar < 1) return false
  if (!isFiniteNumber(s.duration) || s.duration < 0) return false
  if (typeof s.source !== 'string' || !(STRUCTURE_SOURCES as readonly string[]).includes(s.source)) return false
  if (s.model !== undefined && typeof s.model !== 'string') return false
  if (s.processedAt !== undefined && typeof s.processedAt !== 'string') return false
  if (!Array.isArray(s.beats) || !Array.isArray(s.bars) || !Array.isArray(s.sections)) return false
  for (const b of s.beats as unknown[]) {
    const o = b as Record<string, unknown>
    if (!o || typeof o !== 'object' || !isFiniteNumber(o.t) || !isFiniteNumber(o.posInBar)) return false
  }
  for (const b of s.bars as unknown[]) {
    const o = b as Record<string, unknown>
    if (!o || typeof o !== 'object' || !isFiniteNumber(o.index) || !isFiniteNumber(o.start) || !isFiniteNumber(o.end)) return false
  }
  for (const sec of s.sections as unknown[]) {
    const o = sec as Record<string, unknown>
    if (!o || typeof o !== 'object') return false
    if (typeof o.id !== 'string' || typeof o.label !== 'string') return false
    if (!(SECTION_LABELS as readonly string[]).includes(o.label)) return false
    if (!isFiniteNumber(o.ordinal) || !isFiniteNumber(o.start) || !isFiniteNumber(o.end)) return false
    if (!isFiniteNumber(o.startBar) || !isFiniteNumber(o.endBar)) return false
    if (o.end < o.start) return false
  }
  return true
}
