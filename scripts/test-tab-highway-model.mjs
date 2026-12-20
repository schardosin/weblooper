// fretfall highway model from an alphaTab score (headless, Node) + stem↔tab time map.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as alphaTab from '@coderline/alphatab'
import { buildTickLookup, extractPlayedBars, extractTrackNotes } from '../src/tabs/score-extract.ts'
import { buildArrangement } from '../src/tabs/fretfall/song-from-score.ts'
import { audioToTabMs, tabToAudioMs } from '../src/tabs/time-map.ts'

const settings = () => new alphaTab.Settings()
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg} (${a} vs ${b})`)

// ---------- fixture Guitar Pro file ----------
{
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/tab-fixture.gp', import.meta.url)))
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings())
  const lookup = buildTickLookup(score)
  const bars = extractPlayedBars(lookup)
  const ours = extractTrackNotes(score, 0, lookup, bars)
  const built = buildArrangement(score, lookup, 0)
  assert(built, 'arrangement built for the fixture')
  const arr = built.arrangement
  assert.equal(arr.strings, 6)
  assert.equal(arr.notes.length, 32, '8 bars × 4 beats')
  arr.notes.forEach((n, i) => near(n.time * 1000, ours[i].startMs, 1, `note ${i} time`))
  const downbeats = arr.beats.filter(b => b.measure >= 1)
  assert.equal(downbeats.length, 8)
  downbeats.forEach((b, i) => near(b.time * 1000, bars[i].startMs, 1, `bar ${i + 1} start`))
  assert.equal(arr.notes[0].string, 0, 'string 0 = low E')
  assert.equal(arr.notes[0].fret, 0)
  assert.equal(arr.notes[1].fret, 3)
  assert(arr.anchors.length >= 1, 'hand positions suggested')
  near(built.song.length * 1000, bars.at(-1).endMs, 1, 'song length')
  console.log(`PASS fixture → fretfall arrangement: ${arr.notes.length} notes, ${downbeats.length} bars, times match the played bars`)
}

// ---------- techniques, chords and repeats ----------
{
  const tex = '\\tempo 120 \\track "Guitar" \\ts 4 4 ' +
    '\\ro 5.3{b (0 4)}.4 7.3{sl}.4 9.3.4 (0.1 1.2 0.3).4 | ' +
    '\\rc 2 5.4{h}.4 7.4.4 5.4.4 5.5{pm}.4 | ' +
    '0.6.1'
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings())
  const lookup = buildTickLookup(score)
  const bars = extractPlayedBars(lookup)
  assert.equal(bars.length, 5, 'repeat unrolled: 2 bars ×2 + 1')
  const built = buildArrangement(score, lookup, 0)
  assert(built, 'arrangement built')
  const arr = built.arrangement
  assert(arr.notes.some(n => n.bend > 0), 'bend')
  assert(arr.notes.some(n => n.slideTo != null), 'slide')
  assert(arr.notes.some(n => n.hammerOn), 'hammer-on')
  assert(arr.notes.some(n => n.palmMute), 'palm mute')
  assert(arr.chords.length >= 1, 'chord')
  const downbeats = arr.beats.filter(b => b.measure >= 1)
  assert.equal(downbeats.length, bars.length, 'one downbeat per played bar')
  downbeats.forEach((b, i) => near(b.time * 1000, bars[i].startMs, 1, `played bar ${i + 1}`))
  console.log('PASS bends, slides, hammer-ons, palm mutes, chords and repeats reach the model')
}

// ---------- no stringed staff (piano) → null ----------
{
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex('\\track "Piano" \\tuning piano \\ts 4 4 C4.4 D4.4 E4.4 F4.4', settings())
  const lookup = buildTickLookup(score)
  const warn = console.warn
  console.warn = () => {}
  const built = buildArrangement(score, lookup, 0)
  console.warn = warn
  assert.equal(score.tracks[0].staves.some(st => st.isStringed), false)
  assert.equal(built, null, 'a track without strings has no 3D model')
  console.log('PASS a track without a stringed staff gives no model (falls back to 2D)')
}

// ---------- time map ----------
{
  const bars = [0, 2000, 4000].map((s, i) => ({ barIndex: i, barOccurence: 0, startMs: s, endMs: s + 2000 }))
  const pts = [7300, 9180, 11020].map((ms, i) => ({ barIndex: i, barOccurence: 0, barPosition: 0, millisecondOffset: ms }))
  pts.forEach((p, i) => assert.equal(audioToTabMs(pts, bars, p.millisecondOffset), bars[i].startMs, `bar ${i + 1} start exact`))
  near(audioToTabMs(pts, bars, (7300 + 9180) / 2), 1000, 1e-9, 'midpoint')
  near(audioToTabMs(pts, bars, 6300), -1000, 1e-9, 'before the first bar: rate 1')
  const lastRatio = 2000 / (11020 - 9180)
  const barEndAudio = 11020 + 2000 / lastRatio
  near(audioToTabMs(pts, bars, barEndAudio), 6000, 1e-6, 'end of the last bar')
  near(audioToTabMs(pts, bars, barEndAudio + 500) - audioToTabMs(pts, bars, barEndAudio), 500, 1e-6, 'after the last bar: rate 1')
  for (let k = 0; k < 50; k++) {
    const x = 5000 + k * 200
    near(tabToAudioMs(pts, bars, audioToTabMs(pts, bars, x)), x, 0.01, `round trip at ${x}`)
  }
  const shifted = pts.map(p => ({ ...p, millisecondOffset: p.millisecondOffset + 200 }))
  for (const x of [6000, 8000, 10000, 12000]) near(audioToTabMs(shifted, bars, x), audioToTabMs(pts, bars, x - 200), 1e-6, `+200 ms shift at ${x}`)
  near(audioToTabMs(shifted, bars, 9000) - audioToTabMs(pts, bars, 9000), -200 * (2000 / 1880), 1e-6, 'shift moves tab time back')
  assert.equal(audioToTabMs([], [], 1234), 1234, 'no sync points: identity')
  console.log('PASS stem time → tab time: exact at bar starts, linear between, rate 1 outside, invertible, follows offset nudges')
}
console.log('ALL PASS')
