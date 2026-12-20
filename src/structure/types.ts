/**
 * Song structure types — the single source of truth for tempo, bars, beats
 * and labelled sections of a song. Produced by All-In-One (+ SongFormer) in
 * Colab / CLI, or by the in-browser Beat This! preview (beats/bars only).
 */

export const SECTION_LABELS = [
  'intro',
  'verse',
  'pre-chorus',
  'chorus',
  'bridge',
  'solo',
  'inst',
  'break',
  'outro',
] as const
export type SectionLabel = (typeof SECTION_LABELS)[number]

export const STRUCTURE_SOURCES = ['allin1', 'allin1+songformer', 'beat-this'] as const
export type StructureSource = (typeof STRUCTURE_SOURCES)[number]

export const SNAP_MODES = ['off', 'beat', 'bar'] as const
export type SnapMode = (typeof SNAP_MODES)[number]

export interface SongBeat {
  /** Beat time in seconds. */
  t: number
  /** 1-based position of this beat within its bar (1 = downbeat). */
  posInBar: number
}

export interface SongBar {
  /** 1-based bar number. */
  index: number
  start: number
  end: number
}

export interface SongSection {
  id: string
  label: SectionLabel
  /** 1-based occurrence number of this label (Chorus 1, Chorus 2…). */
  ordinal: number
  start: number
  end: number
  /** 1-based first bar of the section. */
  startBar: number
  /** 1-based last bar of the section (inclusive). */
  endBar: number
}

export interface SongStructure {
  version: 1
  bpm: number
  beatsPerBar: number
  beats: SongBeat[]
  bars: SongBar[]
  sections: SongSection[]
  source: StructureSource
  model?: string
  processedAt?: string
  duration: number
}

/** Raw output shape of All-In-One (`allin1.analyze` / all-in-one-infer). */
export interface AllInOneRaw {
  bpm?: number | null
  beats?: number[]
  downbeats?: number[]
  beat_positions?: number[]
  segments?: Array<{ start: number; end: number; label: string }>
}
