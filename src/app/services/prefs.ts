// Typed, localStorage-backed preferences. Existing keys keep their shapes so
// older data (and the legacy UI) read the same values.
import { effect, signal, type Signal } from '@preact/signals'
import type { SnapMode } from '../../structure/types'

const store = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function persisted<T>(key: string, read: (raw: string | null) => T, write: (v: T) => string | null): Signal<T> {
  const s = signal<T>(read(store()?.getItem(key) ?? null))
  let first = true
  effect(() => {
    const v = s.value
    if (first) { first = false; return }
    const raw = write(v)
    try {
      if (raw === null) store()?.removeItem(key)
      else store()?.setItem(key, raw)
    } catch {}
  })
  return s
}

export type ProcessingMethod = 'ask' | 'local' | 'browser' | 'colab'
const METHODS: ProcessingMethod[] = ['ask', 'local', 'browser', 'colab']

export const PREF_KEYS = {
  processingDefault: 'weblooper_processing_default',
  showEngineDetails: 'weblooper_show_engine_details',
  inspectorOpen: 'weblooper_loops_panel',
  tabDisplay: 'weblooper_tab_display',
  noteSpeed: 'weblooper_tab_note_speed',
  snap: 'weblooper_snap_mode',
  viewPrefix: 'weblooper_view_',
} as const

export const processingDefault = persisted<ProcessingMethod>(
  PREF_KEYS.processingDefault,
  raw => (METHODS.includes(raw as ProcessingMethod) ? (raw as ProcessingMethod) : 'ask'),
  v => v,
)

export const showEngineDetails = persisted<boolean>(PREF_KEYS.showEngineDetails, raw => raw === '1', v => (v ? '1' : null))

/** Player & Loops inspector: same key/values as the legacy side panel ('open' | 'closed'). */
export const inspectorOpen = persisted<boolean>(PREF_KEYS.inspectorOpen, raw => raw !== 'closed', v => (v ? 'open' : 'closed'))

export type TabDisplayPref = '3d' | '2d'
export const tabDisplay = persisted<TabDisplayPref>(PREF_KEYS.tabDisplay, raw => (raw === '2d' ? '2d' : '3d'), v => v)

/** Same values as the tab view's NOTE_SPEEDS keys. */
export type NoteSpeedPref = 'slower' | 'normal' | 'faster'
export const noteSpeed = persisted<NoteSpeedPref>(
  PREF_KEYS.noteSpeed,
  raw => (raw === 'slower' || raw === 'faster' ? raw : 'normal'),
  v => v,
)

/** Default snap; unset means "bar when the song has bars, otherwise off" (decided per song). */
export const snapDefault = persisted<SnapMode | null>(
  PREF_KEYS.snap,
  raw => (raw === 'off' || raw === 'beat' || raw === 'bar' ? raw : null),
  v => v,
)

export function lastPracticeView(id: string): string | null {
  try { return store()?.getItem(PREF_KEYS.viewPrefix + id) ?? null } catch { return null }
}
export function setLastPracticeView(id: string, view: string) {
  try { store()?.setItem(PREF_KEYS.viewPrefix + id, view) } catch {}
}
