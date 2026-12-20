// Unit tests for src/structure/model.ts (pure SongStructure helpers).
// Run with: npm run test:structure-model  (tsx scripts/test-structure-model.mjs)
import assert from 'node:assert/strict'
import {
  fromAllInOne,
  sectionDisplayName,
  snapTime,
  barAt,
  sectionAt,
  sectionRange,
  neighborSection,
  nudgeByUnit,
  isValidStructure,
} from '../src/structure/model.ts'

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} expected ${b}, got ${a}`)

// 4/4 @ 120 BPM, 20 s: beats every 0.5 s, downbeats every 2 s → 10 bars.
const beats44 = Array.from({ length: 40 }, (_, i) => i * 0.5)
const raw44 = {
  bpm: 120,
  beats: beats44,
  downbeats: beats44.filter((_, i) => i % 4 === 0),
  beat_positions: beats44.map((_, i) => (i % 4) + 1),
  segments: [
    { start: 0, end: 0, label: 'start' },
    { start: 0, end: 4, label: 'intro' },
    { start: 4, end: 8, label: 'verse' },
    { start: 8, end: 12, label: 'chorus' },
    { start: 12, end: 14, label: 'verse' },
    { start: 14, end: 18, label: 'chorus' },
    { start: 18, end: 18.5, label: 'silence' },
    { start: 18.5, end: 20, label: 'riff' },
    { start: 20, end: 20, label: 'end' },
  ],
}
const s = fromAllInOne(raw44, 20, 'allin1')

console.log('structure-model')

test('drops start/end/silence segments and maps unknown labels to inst', () => {
  assert.deepEqual(
    s.sections.map(x => x.label),
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'inst'],
  )
  assert.equal(s.version, 1)
  assert.equal(s.source, 'allin1')
  assert.equal(s.bpm, 120)
})

test('numbers repeated sections with ordinals', () => {
  assert.deepEqual(
    s.sections.map(x => x.id),
    ['intro-1', 'verse-1', 'chorus-1', 'verse-2', 'chorus-2', 'inst-1'],
  )
  const chorus2 = s.sections[4]
  assert.equal(sectionDisplayName(chorus2), 'Chorus 2')
  assert.equal(sectionDisplayName(chorus2, true), 'C2')
  assert.equal(sectionDisplayName(s.sections[1]), 'Verse 1')
  assert.equal(sectionDisplayName(s.sections[1], true), 'V1')
  assert.equal(sectionDisplayName(s.sections[0]), 'Intro')
})

test('builds bars from downbeats; last bar ends at duration', () => {
  assert.equal(s.bars.length, 10)
  assert.deepEqual(s.bars[0], { index: 1, start: 0, end: 2 })
  assert.deepEqual(s.bars[9], { index: 10, start: 18, end: 20 })
  assert.equal(s.beatsPerBar, 4)
  // startBar/endBar from nearest downbeat
  const chorus1 = s.sections[2]
  assert.equal(chorus1.startBar, 5)
  assert.equal(chorus1.endBar, 6)
  assert.equal(s.beats[5].posInBar, 2)
})

test('detects 3/4 (beatsPerBar = 3) without beat_positions', () => {
  const beats = Array.from({ length: 18 }, (_, i) => i * 0.5)
  const s34 = fromAllInOne(
    { beats, downbeats: beats.filter((_, i) => i % 3 === 0), segments: [] },
    9,
    'beat-this',
  )
  assert.equal(s34.beatsPerBar, 3)
  assert.equal(s34.bars.length, 6)
  assert.equal(s34.bars[5].end, 9)
  assert.equal(s34.bpm, 120)
  assert.deepEqual(s34.beats.slice(0, 4).map(b => b.posInBar), [1, 2, 3, 1])
  assert.equal(s34.sections.length, 0)
})

test('defaults beatsPerBar to 4 with no downbeats', () => {
  const sEmpty = fromAllInOne({ beats: [], downbeats: [], segments: [] }, 10)
  assert.equal(sEmpty.beatsPerBar, 4)
  assert.equal(sEmpty.bars.length, 0)
})

test('snapTime to beat and bar (off is identity)', () => {
  close(snapTime(5.2, s, 'beat'), 5)
  close(snapTime(5.3, s, 'beat'), 5.5)
  close(snapTime(5.2, s, 'bar'), 6)
  close(snapTime(4.9, s, 'bar'), 4)
  close(snapTime(19.8, s, 'bar'), 20)
  close(snapTime(5.2, s, 'off'), 5.2)
})

test('barAt returns 1-based bar and beat', () => {
  assert.deepEqual(barAt(0, s), { bar: 1, beat: 1 })
  assert.deepEqual(barAt(5.2, s), { bar: 3, beat: 3 })
  assert.deepEqual(barAt(19.9, s), { bar: 10, beat: 4 })
})

test('sectionAt finds the containing section', () => {
  assert.equal(sectionAt(9, s)?.id, 'chorus-1')
  assert.equal(sectionAt(8, s)?.id, 'chorus-1')
  assert.equal(sectionAt(18.2, s), null) // dropped silence gap
  assert.equal(sectionAt(20, s)?.id, 'inst-1')
})

test('sectionRange is contiguous and click-order independent', () => {
  const a = sectionRange(s, 'verse-2', 'chorus-2')
  const b = sectionRange(s, 'chorus-2', 'verse-2')
  assert.deepEqual(a, { start: 12, end: 18, ids: ['verse-2', 'chorus-2'] })
  assert.deepEqual(b, a)
  const wide = sectionRange(s, 'chorus-2', 'verse-1')
  assert.deepEqual(wide, { start: 4, end: 18, ids: ['verse-1', 'chorus-1', 'verse-2', 'chorus-2'] })
  assert.equal(sectionRange(s, 'solo-1', 'verse-1'), null)
  assert.deepEqual(sectionRange(s, 'intro-1', 'intro-1'), { start: 0, end: 4, ids: ['intro-1'] })
})

test('neighborSection moves to next / previous section start', () => {
  assert.equal(neighborSection(s, 8, 1)?.id, 'verse-2')
  assert.equal(neighborSection(s, 8, -1)?.id, 'verse-1')
  assert.equal(neighborSection(s, 0, -1), null)
  assert.equal(neighborSection(s, 18.5, 1), null)
})

test('nudgeByUnit moves by bar, beat or 0.5 s, clamped', () => {
  close(nudgeByUnit(5.2, s, 'bar', 1), 6)
  close(nudgeByUnit(6, s, 'bar', 1), 8)
  close(nudgeByUnit(6, s, 'bar', -1), 4)
  close(nudgeByUnit(5, s, 'beat', 1), 5.5)
  close(nudgeByUnit(5, s, 'beat', -1), 4.5)
  close(nudgeByUnit(5.2, s, 'off', 1), 5.7)
  close(nudgeByUnit(0.2, s, 'off', -1), 0)
  close(nudgeByUnit(19.9, s, 'bar', 1), 20)
  close(nudgeByUnit(0, s, 'bar', -1), 0)
})

test('isValidStructure rejects garbage and accepts valid', () => {
  assert.equal(isValidStructure(s), true)
  assert.equal(isValidStructure(JSON.parse(JSON.stringify(s))), true)
  for (const bad of [
    null,
    undefined,
    42,
    'song',
    [],
    {},
    { ...s, version: 2 },
    { ...s, bpm: 'fast' },
    { ...s, beatsPerBar: 0 },
    { ...s, source: 'magic' },
    { ...s, beats: 'x' },
    { ...s, bars: [{ index: 1, start: 0 }] },
    { ...s, sections: [{ ...s.sections[0], label: 'kazoo' }] },
    { ...s, sections: [{ ...s.sections[0], start: 5, end: 1 }] },
  ]) {
    assert.equal(isValidStructure(bad), false, `should reject ${JSON.stringify(bad)?.slice(0, 60)}`)
  }
})

console.log(`\n${passed} structure-model tests passed`)

{
  const { fromAllInOne, alignSectionsToBars } = await import('../src/structure/model.ts')
  const assertA = (await import('node:assert/strict')).default
  const beats = Array.from({ length: 64 }, (_, i) => i * 0.5)
  const s = fromAllInOne({ beats, downbeats: beats.filter((_, i) => i % 4 === 0),
    segments: [{ label: 'intro', start: 0.3, end: 8.4 }, { label: 'solo', start: 8.4, end: 15.7 }, { label: 'outro', start: 15.7, end: 32 }] }, 32)
  const a = alignSectionsToBars(s)
  assertA.deepEqual(a.sections.map(x => [x.start, x.end]), [[0, 8], [8, 16], [16, 32]])
  assertA.deepEqual(a.sections.map(x => [x.startBar, x.endBar]), [[1, 4], [5, 8], [9, 16]])
  console.log('  ✓ aligns section edges to bar lines')
}
