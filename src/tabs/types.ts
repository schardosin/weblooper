/**
 * Tab (Guitar Pro / MusicXML) types shared by storage, the alignment engine and
 * the Tabs view. A TabSheetMeta is stored additively in StemSessionMeta.tabSheet
 * and in the Drive session meta.json; the tab file itself lives next to the stems
 * as `tab.<ext>` (OPFS + the user's own Drive folder) — never shared.
 */

export const TAB_FORMATS = ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'musicxml', 'mxl', 'xml'] as const
export type TabFormat = (typeof TAB_FORMATS)[number]

export const SYNC_CONFIDENCE = ['high', 'medium', 'low', 'none'] as const
export type SyncConfidence = (typeof SYNC_CONFIDENCE)[number]

/** Same shape as alphaTab's FlatSyncPoint (note alphaTab's spelling "Occurence"). */
export interface TabSyncPoint {
  barIndex: number
  barOccurence: number
  barPosition: number
  millisecondOffset: number
}

export interface TabAnchor {
  barIndex: number
  barOccurence: number
  /** Media time (ms) the bar was pinned to. */
  ms: number
}

export interface TabSheetMeta {
  version: 1
  fileName: string
  format: TabFormat
  /** Track the sync was computed from (matched against the guitar stem). */
  trackIndex: number
  /** Track shown in the 2D / 3D views; defaults to trackIndex. Bars are shared, so sync points apply to every track. */
  viewTrackIndex?: number
  syncPoints: TabSyncPoint[]
  confidence: SyncConfidence
  /** Global manual offset already included in syncPoints (ms). */
  offsetMs: number
  anchors?: TabAnchor[]
  alignedAt?: string
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

export function tabFormatFromName(name: string): TabFormat | null {
  const m = /\.([a-z0-9]+)$/i.exec(String(name ?? '').trim())
  if (!m) return null
  const ext = m[1].toLowerCase()
  return (TAB_FORMATS as readonly string[]).includes(ext) ? (ext as TabFormat) : null
}

export function isValidTabSheet(x: unknown): x is TabSheetMeta {
  if (!x || typeof x !== 'object') return false
  const t = x as Record<string, unknown>
  if (t.version !== 1) return false
  if (typeof t.fileName !== 'string' || !t.fileName) return false
  if (typeof t.format !== 'string' || !(TAB_FORMATS as readonly string[]).includes(t.format)) return false
  if (!isNum(t.trackIndex) || t.trackIndex < 0 || !Number.isInteger(t.trackIndex)) return false
  if (t.viewTrackIndex !== undefined && (!isNum(t.viewTrackIndex) || t.viewTrackIndex < 0 || !Number.isInteger(t.viewTrackIndex))) return false
  if (typeof t.confidence !== 'string' || !(SYNC_CONFIDENCE as readonly string[]).includes(t.confidence)) return false
  if (!isNum(t.offsetMs)) return false
  if (t.alignedAt !== undefined && typeof t.alignedAt !== 'string') return false
  if (!Array.isArray(t.syncPoints)) return false
  for (const p of t.syncPoints as unknown[]) {
    const o = p as Record<string, unknown>
    if (!o || typeof o !== 'object') return false
    if (!isNum(o.barIndex) || !isNum(o.barOccurence) || !isNum(o.barPosition) || !isNum(o.millisecondOffset)) return false
  }
  if (t.anchors !== undefined) {
    if (!Array.isArray(t.anchors)) return false
    for (const a of t.anchors as unknown[]) {
      const o = a as Record<string, unknown>
      if (!o || typeof o !== 'object' || !isNum(o.barIndex) || !isNum(o.barOccurence) || !isNum(o.ms)) return false
    }
  }
  return true
}
