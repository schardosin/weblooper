/**
 * Helpers for sessions whose guitar was split into lead + rhythm
 * (Mel-Band RoFormer Lead/Rhythm Guitar, run after BS-RoFormer SW by the CLI /
 * Colab). Lead + rhythm sum back to the full guitar stem, so they replace it
 * in playback; features that need "the guitar" (tab sync) use their sum.
 */
import { GUITAR_SPLIT_STEMS } from './types'

interface NamedBuffer {
  name: string
  buffer: AudioBuffer
}

/** True when both lead and rhythm guitar stems are present. */
export function hasGuitarSplit(names: readonly string[]): boolean {
  return GUITAR_SPLIT_STEMS.every(n => names.includes(n))
}

/** Sample-wise sum of buffers (same rate; length/channels of the largest). */
export function sumAudioBuffers(buffers: AudioBuffer[]): AudioBuffer | null {
  if (!buffers.length) return null
  if (buffers.length === 1) return buffers[0]
  const sampleRate = buffers[0].sampleRate
  const length = Math.max(...buffers.map(b => b.length))
  const numberOfChannels = Math.max(...buffers.map(b => b.numberOfChannels))
  const out = new AudioBuffer({ length, numberOfChannels, sampleRate })
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const dst = out.getChannelData(ch)
    for (const b of buffers) {
      const src = b.getChannelData(Math.min(ch, b.numberOfChannels - 1))
      for (let i = 0; i < src.length; i++) dst[i] += src[i]
    }
  }
  return out
}

/**
 * The guitar part to align a tab against: the full guitar stem, else lead +
 * rhythm summed (split sessions), else "other", else the first stem.
 */
export function guitarStemForTabs(stems: readonly NamedBuffer[]): AudioBuffer | null {
  const byName = new Map(stems.map(s => [s.name, s.buffer]))
  const full = byName.get('guitar')
  if (full) return full
  const parts = GUITAR_SPLIT_STEMS.map(n => byName.get(n)).filter((b): b is AudioBuffer => !!b)
  if (parts.length) return sumAudioBuffers(parts)
  return (stems.find(s => /guitar/i.test(s.name)) ?? stems.find(s => /other/i.test(s.name)) ?? stems[0])?.buffer ?? null
}
