// Keyboard shortcuts: one table drives the handler, the "?" sheet and the
// Settings › Keyboard shortcuts page. Same keys as the original app.

export type Command =
  | { type: 'toggle-play' }
  | { type: 'restart' }
  | { type: 'seek-by'; seconds: number }
  | { type: 'set-start' }
  | { type: 'set-end' }
  | { type: 'toggle-loop' }
  | { type: 'set-rate'; rate: number }
  | { type: 'step-rate'; dir: 1 | -1 }
  | { type: 'section'; dir: 1 | -1; extend: boolean }
  | { type: 'toggle-inspector' }
  | { type: 'focus-view' }
  | { type: 'shortcuts' }
  | { type: 'escape' }

export type CommandType = Command['type']

export type ShortcutGroup = 'Playback' | 'Loop' | 'Speed' | 'Song Map' | 'View'

export interface ShortcutEntry {
  /** Key caps shown to the user. */
  keys: string[]
  label: string
  group: ShortcutGroup
  command: CommandType
}

export const KEYMAP: ShortcutEntry[] = [
  { keys: ['Space'], label: 'Play / pause', group: 'Playback', command: 'toggle-play' },
  { keys: ['R'], label: 'Restart (loop start when looping)', group: 'Playback', command: 'restart' },
  { keys: ['←', '→'], label: 'Seek 1 second', group: 'Playback', command: 'seek-by' },
  { keys: ['['], label: 'Set loop start at current time', group: 'Loop', command: 'set-start' },
  { keys: [']'], label: 'Set loop end at current time', group: 'Loop', command: 'set-end' },
  { keys: ['L'], label: 'Loop on / off', group: 'Loop', command: 'toggle-loop' },
  { keys: ['1', '2', '3', '4', '5', '6'], label: 'Speed 0.25× · 0.75× · 1× · 1.25× · 1.5× · 2×', group: 'Speed', command: 'set-rate' },
  { keys: ['−', '='], label: 'Speed −/+ 0.05×', group: 'Speed', command: 'step-rate' },
  { keys: [',', '.'], label: 'Loop previous / next section (Shift extends)', group: 'Song Map', command: 'section' },
  { keys: ['Alt', '←', '→'], label: 'Nudge tab sync (Tabs view)', group: 'Song Map', command: 'seek-by' },
  { keys: ['P'], label: 'Show / hide Player & Loops', group: 'View', command: 'toggle-inspector' },
  { keys: ['F'], label: '3D focus view', group: 'View', command: 'focus-view' },
  { keys: ['?'], label: 'Keyboard shortcuts', group: 'View', command: 'shortcuts' },
  { keys: ['Esc'], label: 'Close the topmost panel', group: 'View', command: 'escape' },
]

export const RATE_KEYS: Record<string, number> = { '1': 0.25, '2': 0.75, '3': 1, '4': 1.25, '5': 1.5, '6': 2 }

interface KeyLike {
  key: string
  code?: string
  shiftKey?: boolean
  altKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  target?: EventTarget | null
}

function isTypingTarget(t: EventTarget | null | undefined): boolean {
  const el = t as (HTMLElement & { isContentEditable?: boolean }) | null | undefined
  if (!el || typeof el !== 'object' || !('tagName' in el)) return false
  const tag = String(el.tagName).toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true
  if (tag !== 'INPUT') return false
  const type = String((el as HTMLInputElement).type || 'text').toLowerCase()
  // Range sliders, checkboxes and buttons don't take text: shortcuts still apply.
  return !['range', 'checkbox', 'radio', 'button', 'submit'].includes(type)
}

function isInput(t: EventTarget | null | undefined): boolean {
  const el = t as HTMLElement | null | undefined
  return !!el && typeof el === 'object' && 'tagName' in el && String(el.tagName).toUpperCase() === 'INPUT'
}

/** Map a keydown to a command. Keys typed into text fields are ignored (except Escape). */
export function matchKey(e: KeyLike): Command | null {
  if (e.key === 'Escape') return { type: 'escape' }
  if (isTypingTarget(e.target)) return null
  if (e.ctrlKey || e.metaKey) return null

  if (e.code === 'Comma' || e.code === 'Period' || e.key === ',' || e.key === '.' || e.key === '<' || e.key === '>') {
    const dir = e.code === 'Period' || e.key === '.' || e.key === '>' ? 1 : -1
    return { type: 'section', dir, extend: !!e.shiftKey }
  }

  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase()
  switch (key) {
    case ' ':
    case 'spacebar':
      return { type: 'toggle-play' }
    case 'r': return { type: 'restart' }
    // Arrow keys belong to sliders and other inputs that have focus.
    case 'arrowleft': return e.altKey || isInput(e.target) ? null : { type: 'seek-by', seconds: -1 }
    case 'arrowright': return e.altKey || isInput(e.target) ? null : { type: 'seek-by', seconds: 1 }
    case '[': return { type: 'set-start' }
    case ']': return { type: 'set-end' }
    case 'l': return { type: 'toggle-loop' }
    case 'p': return { type: 'toggle-inspector' }
    case 'f': return { type: 'focus-view' }
    case '?': return { type: 'shortcuts' }
    case '-': return { type: 'step-rate', dir: -1 }
    case '=':
    case '+': return { type: 'step-rate', dir: 1 }
  }
  if (key in RATE_KEYS) return { type: 'set-rate', rate: RATE_KEYS[key] }
  return null
}
