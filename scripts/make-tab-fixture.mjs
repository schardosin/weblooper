// Generates scripts/fixtures/tab-fixture.gp: 8 bars, 120 BPM, 4/4, one guitar track,
// one quarter note per beat (a simple ascending/descending riff). Run: node scripts/make-tab-fixture.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import * as alphaTab from '@coderline/alphatab'

// fret.string pairs (string 1 = high e … 6 = low E)
const riff = ['0.6', '3.6', '5.6', '7.6', '0.5', '2.5', '3.5', '5.5', '0.4', '2.4', '4.4', '5.4', '0.3', '2.3', '4.3', '5.3']
const bars = []
for (let b = 0; b < 8; b++) {
  const notes = []
  for (let q = 0; q < 4; q++) notes.push(riff[(b * 4 + q) % riff.length] + '.4')
  bars.push(notes.join(' '))
}
const tex = `\\title "Tab fixture" \\tempo 120 . \\track "Lead Guitar" \\ts 4 4 ${bars.join(' | ')}`
const settings = new alphaTab.Settings()
const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings)
const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings)
mkdirSync(new URL('./fixtures/', import.meta.url), { recursive: true })
writeFileSync(new URL('./fixtures/tab-fixture.gp', import.meta.url), bytes)
console.log(`wrote tab-fixture.gp (${bytes.length} bytes), ${score.masterBars.length} bars, tempo ${score.tempo}, tracks: ${score.tracks.map(t => t.name).join(', ')}`)
