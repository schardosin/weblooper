// Icon set for WebLooper. Paths are ported from Lucide (https://lucide.dev),
// ISC License, Copyright (c) Lucide Contributors. A few music glyphs are
// composed from Lucide primitives.
import type { JSX } from 'preact'

export type IconName =
  | 'play' | 'pause' | 'restart' | 'loop' | 'loop-off' | 'plus' | 'minus' | 'close'
  | 'chevron-left' | 'chevron-right' | 'chevron-down' | 'more' | 'search' | 'trash' | 'edit'
  | 'check' | 'cloud' | 'cloud-check' | 'cloud-off' | 'gear' | 'keyboard' | 'activity' | 'music'
  | 'waveform' | 'stems' | 'youtube' | 'file-audio' | 'drums' | 'bass' | 'guitar' | 'piano'
  | 'vocals' | 'other' | 'mixer' | 'tabs-3d' | 'tabs-2d' | 'lyrics' | 'video' | 'focus'
  | 'sidebar' | 'info' | 'warning' | 'external' | 'upload' | 'download' | 'split' | 'menu'

type Shape = JSX.Element

const p = (d: string): Shape => <path d={d} />
const c = (cx: number, cy: number, r: number): Shape => <circle cx={cx} cy={cy} r={r} />

// Factories: each render gets fresh vnodes (Preact must not reuse one vnode twice).
const ICONS: Record<IconName, () => Shape[]> = {
  play: () => [<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" fill="currentColor" />],
  pause: () => [<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" />, <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" />],
  restart: () => [p('M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'), p('M3 3v5h5')],
  loop: () => [p('m17 2 4 4-4 4'), p('M3 11v-1a4 4 0 0 1 4-4h14'), p('m7 22-4-4 4-4'), p('M21 13v1a4 4 0 0 1-4 4H3')],
  'loop-off': () => [p('m17 2 4 4-4 4'), p('M3 11v-1a4 4 0 0 1 4-4h14'), p('m7 22-4-4 4-4'), p('M21 13v1a4 4 0 0 1-4 4H3'), p('M2 2l20 20')],
  plus: () => [p('M5 12h14'), p('M12 5v14')],
  minus: () => [p('M5 12h14')],
  close: () => [p('M18 6 6 18'), p('m6 6 12 12')],
  'chevron-left': () => [p('m15 18-6-6 6-6')],
  'chevron-right': () => [p('m9 18 6-6-6-6')],
  'chevron-down': () => [p('m6 9 6 6 6-6')],
  more: () => [<circle cx="12" cy="12" r="1.25" fill="currentColor" />, <circle cx="19" cy="12" r="1.25" fill="currentColor" />, <circle cx="5" cy="12" r="1.25" fill="currentColor" />],
  search: () => [c(11, 11, 8), p('m21 21-4.3-4.3')],
  trash: () => [p('M3 6h18'), p('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'), p('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'), p('M10 11v6'), p('M14 11v6')],
  edit: () => [p('M12 20h9'), p('M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z')],
  check: () => [p('M20 6 9 17l-5-5')],
  cloud: () => [p('M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z')],
  'cloud-check': () => [p('M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'), p('m9 13.5 2 2 4-4')],
  'cloud-off': () => [p('m2 2 20 20'), p('M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2'), p('M21.53 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 9.69 5.06')],
  gear: () => [p('M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z'), c(12, 12, 3)],
  keyboard: () => [<rect x="2" y="5" width="20" height="14" rx="2" />, p('M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M10 13h4M7 16h10')],
  activity: () => [p('M22 12h-4l-3 9L9 3l-3 9H2')],
  music: () => [p('M9 18V5l12-2v13'), c(6, 18, 3), c(18, 16, 3)],
  waveform: () => [p('M2 13a2 2 0 0 0 2-2V7a2 2 0 0 1 4 0v13a2 2 0 0 0 4 0V4a2 2 0 0 1 4 0v13a2 2 0 0 0 4 0v-4a2 2 0 0 1 2-2')],
  stems: () => [p('M4 6h16'), p('M4 10h10'), p('M4 14h16'), p('M4 18h7')],
  youtube: () => [p('M2.5 17a24.1 24.1 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.6 49.6 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.1 24.1 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.6 49.6 0 0 1-16.2 0A2 2 0 0 1 2.5 17'), p('m10 15 5-3-5-3z')],
  'file-audio': () => [p('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'), p('M14 2v6h6'), p('M10 18v-6l4-1v5'), c(8.5, 18, 1.5), c(12.5, 16, 1.5)],
  drums: () => [<ellipse cx="12" cy="9" rx="8" ry="3" />, p('M4 9v7c0 1.66 3.58 3 8 3s8-1.34 8-3V9'), p('m18 2-5 6'), p('m6 2 5 6')],
  bass: () => [p('m20 3 1 1'), p('m14.5 6.5 3-3'), p('M14 7 9.5 11.5'), p('M9.68 11.57a3.5 3.5 0 0 0-4.96-.04l-.68.68a3 3 0 0 0 0 4.24l3.51 3.51a3 3 0 0 0 4.24 0l.68-.68a3.5 3.5 0 0 0-.04-4.96'), c(7.5, 16.5, 0.5)],
  guitar: () => [p('m11.9 12.1 4.51-4.51'), p('M20.1 2.3a1 1 0 0 0-1.4 0l-1.11 1.11a2 2 0 0 0-.48.79l-.46 1.37a2 2 0 0 1-.48.78L14.8 7.7'), p('M16.61 3.39a1 1 0 0 1 0 1.42'), p('M13.62 5.77 11.08 3.23a1 1 0 0 0-1.42 0c-.72.72-1.06 1.76-.86 2.76a2.76 2.76 0 0 1-3.3 3.3c-1-.2-2.04.14-2.76.86a1 1 0 0 0 0 1.42l7.6 7.6a2 2 0 0 0 2.83 0l1.5-1.5a5 5 0 0 0 1.37-4.52 2.3 2.3 0 0 1 2.63-2.63'), c(9.5, 14.5, 1)],
  piano: () => [<rect x="3" y="4" width="18" height="16" rx="2" />, p('M8 4v10M12 4v16M16 4v10M8 14v6M16 14v6')],
  vocals: () => [p('M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z'), p('M19 10v2a7 7 0 0 1-14 0v-2'), p('M12 19v3')],
  other: () => [p('M9 18V5l12-2v13'), c(6, 18, 3), c(18, 16, 3)],
  mixer: () => [p('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6')],
  'tabs-3d': () => [p('M8 3 3 21'), p('M16 3l5 18'), p('M12 3v18'), p('M5.5 13h13'), p('M6.7 8h10.6'), p('M4.3 18h15.4')],
  'tabs-2d': () => [p('M3 6h18M3 10h18M3 14h18M3 18h18'), <circle cx="8" cy="10" r="1.6" fill="currentColor" />, <circle cx="15" cy="14" r="1.6" fill="currentColor" />],
  lyrics: () => [p('M17 6.1H3'), p('M21 12.1H3'), p('M15.1 18H3')],
  video: () => [p('m16 13 5.22 3.48a.5.5 0 0 0 .78-.42V7.94a.5.5 0 0 0-.78-.42L16 11'), <rect x="2" y="6" width="14" height="12" rx="2" />],
  focus: () => [p('M15 3h6v6'), p('M9 21H3v-6'), p('m21 3-7 7'), p('m3 21 7-7')],
  sidebar: () => [<rect x="3" y="3" width="18" height="18" rx="2" />, p('M15 3v18')],
  info: () => [c(12, 12, 10), p('M12 16v-4'), p('M12 8h.01')],
  warning: () => [p('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'), p('M12 9v4'), p('M12 17h.01')],
  external: () => [p('M15 3h6v6'), p('M10 14 21 3'), p('M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6')],
  upload: () => [p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), p('m17 8-5-5-5 5'), p('M12 3v12')],
  download: () => [p('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), p('m7 10 5 5 5-5'), p('M12 15V3')],
  split: () => [p('M16 3h5v5'), p('M8 3H3v5'), p('M12 22v-8.3a4 4 0 0 0-1.17-2.83L3 3'), p('m15 9 6-6')],
  menu: () => [p('M4 6h16M4 12h16M4 18h16')],
}

export const ICON_NAMES = Object.keys(ICONS) as IconName[]

export function Icon({ name, size = 20, title, class: cls }: { name: IconName; size?: number; title?: string; class?: string }) {
  return (
    <svg
      class={cls ? `wl-icon ${cls}` : 'wl-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
      data-icon={name}
    >
      {title ? <title>{title}</title> : null}
      {ICONS[name]()}
    </svg>
  )
}

export const STEM_ICON: Record<string, IconName> = {
  drums: 'drums', bass: 'bass', guitar: 'guitar', guitar_lead: 'guitar', guitar_rhythm: 'guitar',
  piano: 'piano', vocals: 'vocals', other: 'other',
}
