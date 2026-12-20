/**
 * Extract what the aligner needs from an alphaTab score: the played bars in
 * playback order (repeats unrolled) with their score times, and the selected
 * track's note events (MIDI pitch, start, duration in score ms).
 *
 * Works headless (no AlphaTabApi): the tick lookup comes from alphaTab's
 * MidiFileGenerator, the same source the player's `api.tickCache` uses.
 */
import * as alphaTab from '@coderline/alphatab'
import type { PlayedBar, ScoreNote } from './align'

const TICKS_PER_QUARTER = 960

type Lookup = { masterBars: Array<{ start: number; end: number; masterBar: { index: number }; tempoChanges: Array<{ tick: number; tempo: number }> }> }

/** Build the MIDI tick lookup for a score (repeats, voltas and tempo changes resolved). */
export function buildTickLookup(score: alphaTab.model.Score, settings = new alphaTab.Settings()): Lookup {
  const midi = new alphaTab.midi.MidiFile()
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
  const gen = new alphaTab.midi.MidiFileGenerator(score, settings, handler)
  gen.generate()
  return gen.tickLookup as unknown as Lookup
}

/** Played bars in playback order, with start/end in score milliseconds. */
export function extractPlayedBars(lookup: Lookup): PlayedBar[] {
  const out: PlayedBar[] = []
  const seen = new Map<number, number>()
  let ms = 0
  let bpm = lookup.masterBars[0]?.tempoChanges[0]?.tempo ?? 120
  for (const mb of lookup.masterBars) {
    const index = mb.masterBar.index
    const occ = seen.get(index) ?? 0
    seen.set(index, occ + 1)
    const startMs = ms
    let t = mb.start
    for (const c of mb.tempoChanges) {
      if (c.tick > t) { ms += ((c.tick - t) * 60000) / (bpm * TICKS_PER_QUARTER); t = c.tick }
      bpm = c.tempo
    }
    ms += ((mb.end - t) * 60000) / (bpm * TICKS_PER_QUARTER)
    out.push({ barIndex: index, barOccurence: occ, startMs, endMs: ms })
  }
  return out
}

/** Tempo at a tick offset within a played bar (tempo changes are absolute ticks). */
function msWithinBar(mb: Lookup['masterBars'][number], startBpm: number, tickOffset: number): number {
  let ms = 0, bpm = startBpm, t = mb.start
  const target = mb.start + tickOffset
  for (const c of mb.tempoChanges) {
    if (c.tick >= target) break
    if (c.tick > t) { ms += ((c.tick - t) * 60000) / (bpm * TICKS_PER_QUARTER); t = c.tick }
    bpm = c.tempo
  }
  return ms + ((target - t) * 60000) / (bpm * TICKS_PER_QUARTER)
}

/** Note events of one track (first staff with notes) in score time, following playback order. */
export function extractTrackNotes(score: alphaTab.model.Score, trackIndex: number, lookup: Lookup, playedBars: PlayedBar[]): ScoreNote[] {
  const track = score.tracks[trackIndex]
  if (!track) return []
  const notes: ScoreNote[] = []
  let bpm = lookup.masterBars[0]?.tempoChanges[0]?.tempo ?? 120
  lookup.masterBars.forEach((mb, i) => {
    const played = playedBars[i]
    const startBpm = bpm
    for (const c of mb.tempoChanges) bpm = c.tempo
    for (const staff of track.staves) {
      const bar: any = staff.bars[mb.masterBar.index]
      if (!bar) continue
      for (const voice of bar.voices as any[]) {
        for (const beat of voice.beats as any[]) {
          if (beat.isRest || !beat.notes?.length) continue
          const startMs = played.startMs + msWithinBar(mb, startBpm, beat.playbackStart)
          const durMs = msWithinBar(mb, startBpm, beat.playbackStart + beat.playbackDuration) - (startMs - played.startMs)
          for (const n of beat.notes as any[]) {
            if (n.isDead || n.isGhost || n.isTieDestination) continue
            const pitch = n.realValue
            if (!Number.isFinite(pitch) || pitch <= 0) continue
            notes.push({ pitch, startMs, durMs: Math.max(20, durMs) })
          }
        }
      }
    }
  })
  return notes.sort((a, b) => a.startMs - b.startMs)
}
