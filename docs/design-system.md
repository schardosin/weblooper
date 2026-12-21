# WebLooper design system

The app's UI lives in `src/app/`. It is Preact + `@preact/signals`, styled with plain CSS on top of the tokens below. Dark mode only. The look follows Apple's dark interface: near-black surfaces, translucent materials, one accent colour, SF Pro type and hairline separators.

## Tokens (`src/app/ui/tokens.css`)

All colours, sizes and motion come from custom properties on `:root`. Don't hard-code colours in screen CSS.

| Group | Tokens |
|---|---|
| Surfaces | `--bg-0` `#000` (page), `--bg-1` `#0D0D0F` (app background), `--bg-2` `#1C1C1E` (cards, panels), `--bg-3` `#2C2C2E` (raised), `--bg-4` `#3A3A3C` (controls, tracks) |
| Fills | `--fill` (control fill), `--fill-2` (hover), `--sep` (hairline separators, 0.5 px) |
| Labels | `--label` (primary text), `--label-2` (60 %, secondary), `--label-3` (30 %, tertiary / hints) |
| Accent | `--accent` `#30D158` WebLooper Green, `--accent-press`, `--accent-soft` (tinted backgrounds), `--on-accent` (text on green) |
| State | `--red` destructive / mute, `--orange` warnings / busy, `--blue` links, `--focus` focus ring |
| Stems | `--stem-drums`, `--stem-bass`, `--stem-guitar`, `--stem-guitar_lead`, `--stem-guitar_rhythm`, `--stem-piano`, `--stem-vocals`, `--stem-other` |
| Sections | `--sec-intro`, `--sec-verse`, `--sec-pre-chorus`, `--sec-chorus`, `--sec-bridge`, `--sec-solo`, `--sec-inst`, `--sec-break`, `--sec-outro` |
| Radii | `--r-1` 6, `--r-2` 10 (controls), `--r-3` 14 (cards), `--r-4` 20 (sheets, large cards), `--r-round` |
| Spacing | `--s-1` 4 px … `--s-8` 64 px (8 px grid) |
| Type | `--t-cap` 11/13, `--t-foot` 13/18, `--t-body` 15/20, `--t-head` 17/22, `--t-title3` 22/28, `--t-title2` 28/34, `--t-large` 34/41 — use as `font: 600 var(--t-head) var(--font)` |
| Fonts | `--font` (SF Pro via `-apple-system`, bundled Inter Variable as fallback — no external fonts), `--mono` |
| Motion | `--ease` `cubic-bezier(.2,.8,.2,1)`, `--dur` 200 ms (0 ms under `prefers-reduced-motion`) |
| Material | `.material` class: `--material` with `backdrop-filter: saturate(180%) blur(20px)`; a solid `--bg-2` fallback where `backdrop-filter` isn't supported |
| Shadows | `--shadow-1` (small), `--shadow-2` (sheets, popovers) |

Colour meaning is fixed: **green** is the one accent (primary actions, active state, solo, loops); **red** only for destructive actions and mute; **orange** only for warnings and busy states; **blue** for links and focus. Stem and section colours identify instruments and sections only.

## Components (`src/app/ui/kit/`)

**Controls** (`controls.tsx`)

| Component | Props | Notes |
|---|---|---|
| `Button` | `variant: 'primary' \| 'secondary' \| 'plain' \| 'destructive'`, `size: 'sm' \| 'md' \| 'lg'` (28/36/44 px), `icon?`, `loading?`, `disabled`, `onClick` | One primary button per area |
| `IconButton` | `icon`, `label` (required: `aria-label` and tooltip), `pressed?` (`aria-pressed`), `active?`, `size`, `variant: 'plain' \| 'filled'` | |
| `SegmentedControl<T>` | `options: { value, label, icon?, disabled?, title? }[]`, `value`, `onChange`, `size`, `ariaLabel`, `iconOnly?` | `role=radiogroup`; arrows / Home / End move the selection |
| `Slider` | `min`, `max`, `step`, `value`, `onInput`, `onCommit`, `format?`, `ariaLabel`, `orientation?`, `disabled` | Native range input; value bubble while dragging |
| `Toggle` | `checked`, `onChange`, `label`, `hideLabel?` | `role=switch` |
| `TextField` | `value`, `onInput`, `onCommit`, `label`, `hideLabel?`, `placeholder`, `type`, `prefix?`, `suffix?`, `error?`, `multiline?`, `autoFocus` | `data-*` props go on the `<input>` |
| `Stepper` | `value`, `onDec`, `onInc`, `decLabel`, `incLabel`, `format` | |
| `Badge` | `tone: 'neutral' \| 'accent' \| 'blue' \| 'orange' \| 'red'`, `icon?` | |
| `ProgressBar` / `ProgressRing` | `value?` (missing = indeterminate), `label` | |

**Overlays** (`overlays.tsx`)

| Component | Notes |
|---|---|
| `Sheet({ open, onClose, title, subtitle?, size, footer, initialFocus? })` | Centred above 700 px wide, a bottom sheet below. Hand-written focus trap; the rest of the app gets `aria-hidden` (no `inert` on Chrome 95). Escape closes the topmost overlay and focus returns to the opener. |
| `ConfirmSheet` / `PromptSheet` | Used through `dialogs` (below) |
| `toast({ message, tone, action?, duration })` + `ToastHost` | Bottom-centre, `role=status` |
| `Menu` / `MenuButton({ items, label })` | Positioned with `@floating-ui/dom` (flip, shift); `role=menu`, arrows and Enter; items `{ label, icon?, hint?, destructive?, disabled?, checked?, run }` or `'separator'` |
| `Popover({ anchor, onClose, label })` | Same positioning; closes on Escape or outside click |

**Layout** (`layout.tsx`): `Toolbar({ left, center, right })` (material), `Card`, `InspectorSection({ title, action })`, `EmptyState({ icon, title, text, actions })`, `Skeleton`.

**Widgets** (`src/app/ui/mount-widget.tsx`): `Widget({ mount, props })` hosts an imperative widget (StemPlayer UI, alphaTab, the fretfall canvas, the Song Map). It mounts once, forwards prop changes to `update`, calls `destroy` on unmount, and never lets Preact re-render the widget's DOM.

## Dialogs (`src/app/ui/dialogs.tsx`)

Never use `alert`, `confirm` or `prompt`. Use:

```ts
import { dialogs } from '../ui/dialogs'

const { ok, checked } = await dialogs.confirm({
  title: 'Delete “Song”?', message: 'Removes stems, tabs, loops and lyrics from this device.',
  confirmLabel: 'Delete', destructive: true, checkbox: { label: 'Also delete from Google Drive' },
})
const name = await dialogs.prompt({ title: 'Save loop', label: 'Name', initial: 'Loop 0:48–0:56', confirmLabel: 'Save' }) // string | null
await dialogs.alert({ title: 'No results yet', message: '…' })
dialogs.notify('Saved', 'accent')
```

`dialogs` renders into a single `#wl-overlays` root, so non-Preact modules (for example the tab view's `confirmRemove`) can call it too.

## Icons (`src/app/ui/icons.tsx`)

`<Icon name="play" size={20} title?="…" />` — one SVG set ported from [Lucide](https://lucide.dev) (ISC): 24×24 viewBox, `currentColor` stroke at 1.75, round caps and joins, `aria-hidden` unless `title` is set. `STEM_ICON` maps stem names to instrument icons. Don't use text characters (▶ ✕ ↺) as icons in new UI.

## Layout rules

- **No page scrolling** in the Library, Practice or Settings screens: each screen fills the viewport and only its lists (song grid, inspector, lyrics, settings pane) scroll inside. The landing page scrolls inside its own container. Every screen is tested at 1728×963, 1440×900, 1024×768, 768×1024, 390×844, 360×640 and 844×390.
- **Practice:** top bar 52 px · Song Map + timeline · view next to the inspector · transport. The Player & Loops inspector is docked at 320 px at 1024 px and wider (and remembers open/closed), an overlay from the right below that, and a bottom sheet under 700 px; when hidden, a summary strip shows the loop and speed (a bar above the transport on phones).
- **Breakpoints:** 700 px (phone layouts, bottom sheets), 900 px (icon-only view switcher), 1024 px (docked inspector).
- Views in Practice stay mounted once visited, so switching never restarts audio or reloads a tab.

## Copy

- Sentence case everywhere ("Separate stems", not "SEPARATE STEMS" or "Separate Stems"). No ALL CAPS labels.
- Say what happens in the user's terms: "This computer", "Browser", "Cloud". Engine and model names (BS-RoFormer, htdemucs_6s, WebGPU) appear only under **Advanced** and in Settings › About.
- Progress text is a plain sentence ("Splitting guitar into lead and rhythm…"), with an ellipsis while it runs.
- Errors say what went wrong and what to do next ("Couldn't read this file. Try MP3, WAV, FLAC or M4A.").

## Accessibility

- Every icon-only control has a label (`IconButton` requires one); toggles use `role=switch`, segmented controls `role=radiogroup`, faders `role=slider` with `aria-valuetext`.
- `:focus-visible` shows a 2 px `--focus` ring; nothing removes it without a replacement.
- Sheets trap focus, return it to the opener and close on Escape; Escape closes the topmost overlay first.
- Motion respects `prefers-reduced-motion` (`--dur` becomes 0, the landing animations stop).
- Text meets contrast on `--bg-1`/`--bg-2`: body text uses `--label`, secondary `--label-2`; `--label-3` is for hints only.
- Browser floor: Chrome 95, Safari 15, Firefox 91. No `inert`, Popover API, View Transitions, `color-mix()`, `@layer` or `@container` in UI code (`npm run test:browser-compat` checks the built CSS on real Chromium 95).
