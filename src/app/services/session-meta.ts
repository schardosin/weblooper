// One place to change a stem session's metadata: writes the local manifest,
// then Drive's meta.json when the session is in the cloud.
import type { StemSessionMeta } from '../../stems/persistence'
import type { LoopPreset, StemMixState } from '../../stems/types'
import type { SongStructure } from '../../structure/types'
import type { LyricTrack } from '../../lyrics/types'
import type { TabSheetMeta } from '../../tabs/types'

export interface SessionMetaPatch {
  presets?: LoopPreset[]
  stemMix?: StemMixState
  songStructure?: SongStructure
  lyricTrack?: LyricTrack
  /** `null` removes the tab sheet. */
  tabSheet?: TabSheetMeta | null
}

export async function patch(id: string, p: SessionMetaPatch, opts: { cloud?: boolean } = {}): Promise<void> {
  if (!id) return
  const s = await import('../../stems/persistence')
  if (p.presets) s.updateStemSessionPresets(id, p.presets)
  if (p.stemMix) s.updateStemSessionMix(id, p.stemMix)
  if (p.songStructure) s.updateStemSessionStructure(id, p.songStructure)
  if (p.lyricTrack) s.updateStemSessionLyricTrack(id, p.lyricTrack)
  if ('tabSheet' in p) s.updateStemSessionTabSheet(id, p.tabSheet ?? undefined)
  if (opts.cloud === false) return
  try {
    const d = await import('../../drive')
    if (d.isSignedIn() && d.isSessionInCloud(id)) {
      const cloudPatch: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(p)) cloudPatch[k] = v ?? undefined
      await d.updateCloudStemMeta(id, cloudPatch as Partial<StemSessionMeta>)
    }
  } catch {}
}

const mixTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** Mixer changes are frequent: save 800 ms after the last change. */
export function patchMixDebounced(id: string, getMix: () => StemMixState, onSaved?: (mix: StemMixState) => void, delay = 800) {
  const prev = mixTimers.get(id)
  if (prev) clearTimeout(prev)
  mixTimers.set(id, setTimeout(() => {
    mixTimers.delete(id)
    const mix = getMix()
    onSaved?.(mix)
    void patch(id, { stemMix: mix })
  }, delay))
}

export function flushMix(id: string) {
  const t = mixTimers.get(id)
  if (t) { clearTimeout(t); mixTimers.delete(id) }
}
