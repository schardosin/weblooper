import assert from 'node:assert/strict'
import { alignTab } from '../src/tabs/align.ts'

// Synthetic end-to-end test of the tab ↔ audio aligner: a score (bars + notes)
// is rendered to "performance" audio with smooth tempo drift, a lead-in and
// noise; the aligner must recover every bar start.
const SR = 22050
let seed = 12345
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)

function makeScore(nBars, bpm = 120) {
  const barMs = (60000 / bpm) * 4
  const bars = [], notes = []
  for (let b = 0; b < nBars; b++) {
    bars.push({ barIndex: b, barOccurence: 0, startMs: b * barMs, endMs: (b + 1) * barMs })
    for (let q = 0; q < 4; q++) notes.push({ pitch: 40 + Math.floor(rand() * 36), startMs: b * barMs + q * (barMs / 4), durMs: barMs / 4 })
  }
  return { bars, notes, barMs }
}

/** Render notes with per-bar tempo factors; returns samples and true bar starts (ms). */
function render(score, { leadInSec = 0, drift = 0.08, noiseDb = -30, factors } = {}) {
  const f = factors ?? score.bars.map((_, b) => 1 + drift * Math.sin(b * 0.7) * (0.6 + 0.4 * Math.cos(b * 0.31)))
  const trueStarts = []
  let t = leadInSec * 1000
  for (let b = 0; b < score.bars.length; b++) { trueStarts.push(t); t += score.barMs * f[b] }
  const total = Math.ceil(((t + 1500) / 1000) * SR)
  const out = new Float32Array(total)
  const noiseAmp = 10 ** (noiseDb / 20)
  for (let i = 0; i < total; i++) out[i] = (rand() * 2 - 1) * noiseAmp
  for (const n of score.notes) {
    const b = Math.floor(n.startMs / score.barMs + 1e-6)
    const within = (n.startMs - b * score.barMs) * f[b]
    const start = Math.round(((trueStarts[b] + within) / 1000) * SR)
    const len = Math.round(((n.durMs * f[b]) / 1000) * SR)
    const f0 = 440 * 2 ** ((n.pitch - 69) / 12)
    for (let i = 0; i < len && start + i < total; i++) {
      const env = Math.exp(-i / (0.25 * SR)) * Math.min(1, i / 40)
      let v = 0
      for (let h = 1; h <= 4; h++) v += (0.6 ** (h - 1)) * Math.sin((2 * Math.PI * f0 * h * i) / SR)
      out[start + i] += 0.25 * env * v
    }
  }
  return { samples: out, trueStarts, factors: f }
}

const errors = (times, truth) => times.map((t, i) => Math.abs(t - truth[i]))
const maxErr = (times, truth) => Math.max(...errors(times, truth))

// 1) Full tab, ±8 % drift, 7.3 s lead-in, noise.
{
  const score = makeScore(16)
  const perf = render(score, { leadInSec: 7.3 })
  const t0 = performance.now()
  const r = alignTab({ notes: score.notes, bars: score.bars, samples: perf.samples, sampleRate: SR })
  const ms = performance.now() - t0
  const err = maxErr(r.barTimesMs, perf.trueStarts)
  console.log(`  full tab: max bar error ${err.toFixed(1)} ms, confidence ${r.confidence}, cost ${r.meanCost.toFixed(3)}, ${ms.toFixed(0)} ms`)
  assert(err <= 40, `every bar within 40 ms (got ${err.toFixed(1)})`)
  assert.equal(r.confidence, 'high')
  for (let i = 1; i < r.barTimesMs.length; i++) assert(r.barTimesMs[i] > r.barTimesMs[i - 1], 'strictly monotonic')
  assert.equal(r.syncPoints.length, 16)
  assert.deepEqual(Object.keys(r.syncPoints[0]).sort(), ['barIndex', 'barOccurence', 'barPosition', 'millisecondOffset'])
  console.log('✓ full tab with tempo drift and lead-in: every bar within 40 ms, high confidence, monotonic')

  // 2) Exact downbeats supplied (Song Map): snap to ≤ 5 ms.
  const downbeats = perf.trueStarts.map(t => (t + (rand() - 0.5) * 4) / 1000)
  const r2 = alignTab({ notes: score.notes, bars: score.bars, samples: perf.samples, sampleRate: SR, downbeats })
  const err2 = maxErr(r2.barTimesMs, perf.trueStarts)
  console.log(`  with downbeats: max bar error ${err2.toFixed(1)} ms`)
  assert(err2 <= 5, `snapped to downbeats within 5 ms (got ${err2.toFixed(1)})`)
  console.log('✓ snapping to Song Map downbeats: every bar within 5 ms')

  // 3) Offset is applied to sync points.
  const r3 = alignTab({ notes: score.notes, bars: score.bars, samples: perf.samples, sampleRate: SR, downbeats, offsetMs: 120 })
  assert(r3.syncPoints.every((p, i) => Math.abs(p.millisecondOffset - (r2.syncPoints[i].millisecondOffset + 120)) <= 1), 'offset applied')
  console.log('✓ manual offset applied to sync points')
}

// 4) Solo-only tab: bars 5–12 of a 24-bar performance, found by subsequence DTW.
{
  seed = 777
  const full = makeScore(24)
  const perf = render(full, { leadInSec: 3 })
  const soloBars = full.bars.slice(4, 12).map((b, i) => ({ ...b, barIndex: i, startMs: b.startMs - full.bars[4].startMs, endMs: b.endMs - full.bars[4].startMs }))
  const soloNotes = full.notes.filter(n => n.startMs >= full.bars[4].startMs && n.startMs < full.bars[12].startMs).map(n => ({ ...n, startMs: n.startMs - full.bars[4].startMs }))
  const r = alignTab({ notes: soloNotes, bars: soloBars, samples: perf.samples, sampleRate: SR })
  const truth = perf.trueStarts.slice(4, 12)
  const err = maxErr(r.barTimesMs, truth)
  console.log(`  solo-only tab: max bar error ${err.toFixed(1)} ms (first bar at ${(r.barTimesMs[0] / 1000).toFixed(2)} s, truth ${(truth[0] / 1000).toFixed(2)} s)`)
  assert(err <= 40, `solo located within 40 ms (got ${err.toFixed(1)})`)
  // Section window (e.g. the user looped "Solo") gives the same answer.
  const rw = alignTab({ notes: soloNotes, bars: soloBars, samples: perf.samples, sampleRate: SR, sectionWindowMs: [truth[0], truth[7] + full.barMs] })
  assert(maxErr(rw.barTimesMs, truth) <= 40, 'solo located within the section window')
  console.log('✓ solo-only tab located in a longer recording (subsequence DTW, with and without a section window)')
}

// 5) Anchor at bar 9 is honoured exactly, neighbours stay consistent.
{
  seed = 4242
  const score = makeScore(16)
  const perf = render(score, { leadInSec: 2 })
  const pinned = perf.trueStarts[8] + 7
  const r = alignTab({ notes: score.notes, bars: score.bars, samples: perf.samples, sampleRate: SR, anchors: [{ barIndex: 8, barOccurence: 0, ms: pinned }] })
  assert.equal(Math.round(r.barTimesMs[8]), Math.round(pinned), 'anchored bar uses the pinned time')
  assert(maxErr(r.barTimesMs, perf.trueStarts) <= 40, 'other bars still aligned')
  for (let i = 1; i < r.barTimesMs.length; i++) assert(r.barTimesMs[i] > r.barTimesMs[i - 1])
  console.log('✓ anchor at bar 9 honoured, other bars within 40 ms')
}

// 5b) Distorted guitar (saturation, power-chord fifths, vibrato, palm mutes, bleed):
// absolute match cost is much higher than clean audio, but the alignment is
// still right, so confidence must stay high — it reflects bar placement.
{
  seed = 4242
  const score = makeScore(24)
  const f = score.bars.map((_, b) => 1 + 0.05 * Math.sin(b * 0.7))
  const trueStarts = []
  let t = 3000
  for (let b = 0; b < score.bars.length; b++) { trueStarts.push(t); t += score.barMs * f[b] }
  const total = Math.ceil(((t + 1500) / 1000) * SR)
  const out = new Float32Array(total)
  for (let i = 0; i < total; i++) out[i] = (rand() * 2 - 1) * 10 ** (-24 / 20)
  for (const n of score.notes) {
    const b = Math.floor(n.startMs / score.barMs + 1e-6)
    const start = Math.round(((trueStarts[b] + (n.startMs - b * score.barMs) * f[b]) / 1000) * SR)
    const len = Math.round(((n.durMs * f[b]) / 1000) * SR)
    const muted = rand() < 0.4
    const f0 = 440 * 2 ** ((n.pitch - 69 + (rand() - 0.5) * 0.6) / 12)
    let ph = 0, ph5 = 0
    for (let i = 0; i < len && start + i < total; i++) {
      const env = Math.exp(-i / ((muted ? 0.04 : 0.3) * SR)) * Math.min(1, i / 30)
      const fb = f0 * (1 + 0.008 * Math.sin((2 * Math.PI * 5.5 * i) / SR))
      ph += (2 * Math.PI * fb) / SR; ph5 += (2 * Math.PI * fb * 1.4983) / SR
      out[start + i] += Math.tanh(25 * 0.3 * env * (Math.sin(ph) + 0.8 * Math.sin(ph5) + 0.5 * Math.sin(2 * ph))) * 0.4
    }
  }
  const downbeats = trueStarts.map(x => (x + (rand() - 0.5) * 20) / 1000)
  const r = alignTab({ notes: score.notes, bars: score.bars, samples: out, sampleRate: SR, downbeats })
  const err = maxErr(r.barTimesMs, trueStarts)
  if (process.env.DEBUG_ALIGN) console.log(errors(r.barTimesMs, trueStarts).map(e => e.toFixed(0)).join(' '))
  console.log(`  distorted: cost ${r.meanCost.toFixed(3)}, contrast ${r.contrast.toFixed(3)}, snapped ${(r.snappedRatio * 100).toFixed(0)} %, confidence ${r.confidence}, max error ${err.toFixed(0)} ms`)
  assert(err <= 40, `distorted guitar: every bar within 40 ms (got ${err.toFixed(0)})`)
  assert.equal(r.confidence, 'high', 'a correct sync on a distorted stem is reported as high')
  // A tab for a different riff on the same audio must not be called high/medium.
  seed = 777
  const wrong = makeScore(24)
  const rw = alignTab({ notes: wrong.notes, bars: wrong.bars, samples: out, sampleRate: SR, downbeats })
  console.log(`  wrong tab: contrast ${rw.contrast.toFixed(3)}, snapped ${(rw.snappedRatio * 100).toFixed(0)} %, confidence ${rw.confidence}`)
  assert.equal(rw.confidence, 'low', 'a tab for different music is reported as low')
  console.log('✓ distorted guitar stem: correct sync reported as high; wrong tab reported as low')
}

// 6) Pure noise → low confidence.
{
  seed = 99
  const score = makeScore(16)
  const noise = new Float32Array(SR * 40)
  for (let i = 0; i < noise.length; i++) noise[i] = (rand() * 2 - 1) * 0.3
  const r = alignTab({ notes: score.notes, bars: score.bars, samples: noise, sampleRate: SR })
  console.log(`  noise: confidence ${r.confidence}, cost ${r.meanCost.toFixed(3)}`)
  assert.equal(r.confidence, 'low', 'pure noise gives low confidence')
  for (let i = 1; i < r.barTimesMs.length; i++) assert(r.barTimesMs[i] > r.barTimesMs[i - 1])
  console.log('✓ unrelated audio reported as low confidence (still monotonic)')
}

// 7) Runtime: 4-minute song (120 bars) aligns in under 6 s.
{
  seed = 2024
  const score = makeScore(120)
  const perf = render(score, { leadInSec: 4 })
  const t0 = performance.now()
  const r = alignTab({ notes: score.notes, bars: score.bars, samples: perf.samples, sampleRate: SR })
  const ms = performance.now() - t0
  const err = maxErr(r.barTimesMs, perf.trueStarts)
  console.log(`  4-minute song: ${ms.toFixed(0)} ms, max bar error ${err.toFixed(1)} ms`)
  if (err > 40) console.log('  errors', errors(r.barTimesMs, perf.trueStarts).map((e, i) => e > 40 ? `${i}:${e.toFixed(0)}` : '').filter(Boolean).join(' '))
  assert(ms < 6000, `aligns a 4-minute song in under 6 s (took ${ms.toFixed(0)} ms)`)
  assert(err <= 40, `4-minute song bars within 40 ms (got ${err.toFixed(1)})`)
  console.log('✓ 4-minute song aligned in under 6 s')
}
console.log('\ntab-align tests passed')

// 8) Score extraction from a real Guitar Pro file (repeats unrolled, notes in score time).
{
  const { readFileSync } = await import('node:fs')
  const alphaTab = await import('@coderline/alphatab')
  const { buildTickLookup, extractPlayedBars, extractTrackNotes } = await import('../src/tabs/score-extract.ts')
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/tab-fixture.gp', import.meta.url)))
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings())
  const lookup = buildTickLookup(score)
  const bars = extractPlayedBars(lookup)
  const notes = extractTrackNotes(score, 0, lookup, bars)
  assert.equal(bars.length, 8)
  assert(bars.every((b, i) => b.barIndex === i && b.barOccurence === 0 && Math.abs(b.startMs - i * 2000) < 1 && Math.abs(b.endMs - (i + 1) * 2000) < 1), 'bars at 2 s each (120 BPM, 4/4)')
  assert.equal(notes.length, 32)
  assert(notes.every((n, i) => Math.abs(n.startMs - i * 500) < 1 && Math.abs(n.durMs - 500) < 1), 'one quarter note per beat')
  assert.equal(notes[0].pitch, 40, 'low E open string = MIDI 40')

  // Repeats: |: bar 1-2 :| bar 3 → played bars 0,1,0,1,2 with occurrences.
  const rep = alphaTab.importer.ScoreLoader.loadAlphaTex('\\tempo 120 . \\ts 4 4 \\ro 0.6.4 0.6.4 0.6.4 0.6.4 | \\rc 2 3.6.4 3.6.4 3.6.4 3.6.4 | 5.6.4 5.6.4 5.6.4 5.6.4', new alphaTab.Settings())
  const repBars = extractPlayedBars(buildTickLookup(rep))
  assert.deepEqual(repBars.map(b => [b.barIndex, b.barOccurence]), [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]], 'repeats unrolled with occurrences')
  assert(Math.abs(repBars[4].startMs - 8000) < 1)
  console.log('✓ score extraction: played bars (repeats unrolled) and track notes from a Guitar Pro file')

  // Fixture end-to-end: render the fixture's notes at 105 % tempo with a 2 s offset and align.
  const factors = bars.map(() => 1 / 1.05)
  const perf = render({ bars, notes, barMs: 2000 }, { leadInSec: 2, factors })
  const r = alignTab({ notes, bars, samples: perf.samples, sampleRate: SR })
  const err = maxErr(r.barTimesMs, perf.trueStarts)
  assert(err <= 40, `fixture bars within 40 ms (got ${err.toFixed(1)})`)
  console.log(`✓ fixture Guitar Pro tab aligned to a faster performance (max error ${err.toFixed(1)} ms)`)
}
console.log('tab-align score extraction passed')
