import type { ComponentChildren, GenericEventHandler, KeyboardEventHandler } from 'preact'
import { createPortal } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { signal } from '@preact/signals'
import { autoUpdate, computePosition, flip, offset, shift, type Placement } from '@floating-ui/dom'
import { Icon, type IconName } from '../icons'
import { Button, IconButton, TextField, Toggle, cx, type Tone } from './controls'
import './overlays.css'

/* ------------------------------------------------------------------ */
/* Overlay stack: z-order, Escape order, focus return, aria-hidden.    */
/* ------------------------------------------------------------------ */

interface Layer { id: number; el: HTMLElement; close: () => void; modal: boolean }
const stack: Layer[] = []
let layerSeq = 0

export function overlayRoot(): HTMLElement {
  let root = document.getElementById('wl-overlays')
  if (!root) {
    root = document.createElement('div')
    root.id = 'wl-overlays'
    document.body.appendChild(root)
  }
  return root
}

/** True while any sheet/menu/popover is open (global shortcuts should yield). */
export const hasOverlay = () => stack.length > 0
export const overlayCount = signal(0)

function syncAria() {
  const root = overlayRoot()
  const modalOpen = stack.some(l => l.modal)
  for (const child of Array.from(document.body.children)) {
    if (child === root || child.tagName === 'SCRIPT') continue
    if (modalOpen) child.setAttribute('aria-hidden', 'true')
    else child.removeAttribute('aria-hidden')
  }
  const topModal = [...stack].reverse().find(l => l.modal)
  for (const l of stack) {
    if (topModal && l !== topModal && stack.indexOf(l) < stack.indexOf(topModal)) l.el.setAttribute('aria-hidden', 'true')
    else l.el.removeAttribute('aria-hidden')
  }
  overlayCount.value = stack.length
}

function onGlobalKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !stack.length) return
  e.preventDefault()
  e.stopPropagation()
  stack[stack.length - 1].close()
}

function pushLayer(el: HTMLElement, close: () => void, modal: boolean): () => void {
  const layer: Layer = { id: ++layerSeq, el, close, modal }
  if (!stack.length) document.addEventListener('keydown', onGlobalKey, true)
  stack.push(layer)
  el.style.zIndex = String(1000 + stack.length * 10)
  syncAria()
  return () => {
    const i = stack.indexOf(layer)
    if (i >= 0) stack.splice(i, 1)
    if (!stack.length) document.removeEventListener('keydown', onGlobalKey, true)
    syncAria()
  }
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.offsetParent !== null || el === document.activeElement)
}

/** A dedicated layer element per overlay so portals never share a container. */
function useLayerElement(active: boolean, cls: string): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!active) return
    const node = document.createElement('div')
    node.className = cls
    overlayRoot().appendChild(node)
    setEl(node)
    return () => { node.remove(); setEl(null) }
  }, [active])
  return el
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const EXIT_MS = 200

/** Keeps an overlay mounted for its exit transition. */
function usePresence(open: boolean): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setShown(true)) })
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2) }
    }
    setShown(false)
    const t = setTimeout(() => setMounted(false), reducedMotion() ? 0 : EXIT_MS)
    return () => clearTimeout(t)
  }, [open])
  return { mounted, shown }
}

/* ------------------------------------------------------------------ */
/* Sheet                                                               */
/* ------------------------------------------------------------------ */

export interface SheetProps {
  open: boolean
  onClose: () => void
  title?: ComponentChildren
  subtitle?: ComponentChildren
  size?: 'sm' | 'md' | 'lg'
  children?: ComponentChildren
  footer?: ComponentChildren
  /** Selector inside the sheet to focus first. */
  initialFocus?: string
  class?: string
  role?: 'dialog' | 'alertdialog'
  hideClose?: boolean
  [key: `data-${string}`]: string | undefined
}

export function Sheet({ open, onClose, title, subtitle, size = 'md', children, footer, initialFocus, class: cls, role = 'dialog', hideClose, ...rest }: SheetProps) {
  const { mounted, shown } = usePresence(open)
  const layer = useLayerElement(mounted, 'wl-layer')
  const panel = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const titleId = useRef(`wl-sheet-${++layerSeq}`).current

  const openerRef = useRef<HTMLElement | null>(null)
  // Remember the opener as soon as `open` turns true — before the layer and its
  // (possibly autofocusing) children mount.
  useLayoutEffect(() => {
    if (!open) return
    const a = document.activeElement as HTMLElement | null
    if (!layer || !layer.contains(a)) openerRef.current = a
  }, [open])
  // While the sheet animates out, keep focus on the opener (autofocus timers
  // inside the sheet must not pull it back), and restore it after removal.
  useLayoutEffect(() => {
    if (open || !layer) return
    const opener = openerRef.current
    const restore = () => {
      const a = document.activeElement
      if (opener && document.contains(opener) && (!a || a === document.body || layer.contains(a))) opener.focus()
    }
    layer.addEventListener('focusin', restore)
    return () => { layer.removeEventListener('focusin', restore); restore() }
  }, [open, layer])

  useLayoutEffect(() => {
    if (!open || !layer) return
    const opener = openerRef.current
    const pop = pushLayer(layer, () => closeRef.current(), true)
    const focusFirst = () => {
      const p = panel.current
      if (!p) return
      const target = (initialFocus && p.querySelector<HTMLElement>(initialFocus)) || p.querySelector<HTMLElement>('[data-autofocus]') || focusables(p).find(el => !el.classList.contains('wl-sheet__close')) || p
      if (!p.contains(document.activeElement)) target.focus()
    }
    focusFirst()
    const raf = requestAnimationFrame(focusFirst)
    return () => {
      cancelAnimationFrame(raf)
      pop()
      if (opener && document.contains(opener)) opener.focus()
    }
  }, [open, layer])

  if (!mounted || !layer) return null

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return
    const items = focusables(panel.current)
    if (!items.length) { e.preventDefault(); panel.current.focus(); return }
    const first = items[0], last = items[items.length - 1]
    const active = document.activeElement as HTMLElement
    if (e.shiftKey && (active === first || !panel.current.contains(active))) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && (active === last || !panel.current.contains(active))) { e.preventDefault(); first.focus() }
  }

  return createPortal(
    <div class={cx('wl-sheet-wrap', shown && open && 'is-open')} onKeyDown={onKeyDown as unknown as KeyboardEventHandler<HTMLDivElement>}>
      <div class="wl-backdrop" onClick={() => closeRef.current()} aria-hidden="true" />
      <div
        {...rest}
        ref={panel}
        class={cx('wl-sheet', `wl-sheet--${size}`, cls)}
        role={role}
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        {(title || !hideClose) && (
          <header class="wl-sheet__head">
            <div class="wl-sheet__titles">
              {title && <h2 id={titleId} class="wl-sheet__title">{title}</h2>}
              {subtitle && <p class="wl-sheet__subtitle">{subtitle}</p>}
            </div>
            {!hideClose && <IconButton class="wl-sheet__close" icon="close" label="Close" size="sm" variant="filled" onClick={() => closeRef.current()} />}
          </header>
        )}
        <div class="wl-sheet__body">{children}</div>
        {footer && <footer class="wl-sheet__foot">{footer}</footer>}
      </div>
    </div>,
    layer,
  )
}

/* ------------------------------------------------------------------ */
/* Confirm / Prompt                                                    */
/* ------------------------------------------------------------------ */

export interface ConfirmOptions {
  title: string
  message?: ComponentChildren
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  checkbox?: { label: string; default?: boolean }
}
export interface ConfirmResult { ok: boolean; checked: boolean }

export function ConfirmSheet({ open, options, onResolve }: { open: boolean; options: ConfirmOptions; onResolve: (r: ConfirmResult) => void }) {
  const [checked, setChecked] = useState(!!options.checkbox?.default)
  const done = (ok: boolean) => onResolve({ ok, checked: ok && checked })
  return (
    <Sheet
      open={open}
      onClose={() => done(false)}
      title={options.title}
      size="sm"
      role="alertdialog"
      hideClose
      class="wl-confirm"
      data-role="confirm-sheet"
      initialFocus="[data-confirm-default]"
      footer={<>
        <Button variant="secondary" onClick={() => done(false)} data-action="cancel" {...(options.destructive ? { 'data-confirm-default': '' } : {})}>{options.cancelLabel ?? 'Cancel'}</Button>
        <Button variant={options.destructive ? 'destructive' : 'primary'} onClick={() => done(true)} data-action="confirm" {...(options.destructive ? {} : { 'data-confirm-default': '' })}>{options.confirmLabel ?? 'OK'}</Button>
      </>}
    >
      {options.message && <p class="wl-confirm__msg">{options.message}</p>}
      {options.checkbox && <Toggle class="wl-confirm__check" label={options.checkbox.label} checked={checked} onChange={setChecked} />}
    </Sheet>
  )
}

export interface PromptOptions {
  title: string
  label?: string
  message?: ComponentChildren
  initial?: string
  placeholder?: string
  multiline?: boolean
  confirmLabel?: string
  validate?: (v: string) => string | null
  size?: 'sm' | 'md' | 'lg'
}

export function PromptSheet({ open, options, onResolve }: { open: boolean; options: PromptOptions; onResolve: (v: string | null) => void }) {
  const [value, setValue] = useState(options.initial ?? '')
  const [error, setError] = useState<string | null>(null)
  const submit = (e?: Event) => {
    e?.preventDefault()
    const err = options.validate ? options.validate(value) : value.trim() ? null : 'Enter a value.'
    if (err) { setError(err); return }
    onResolve(value)
  }
  return (
    <Sheet
      open={open}
      onClose={() => onResolve(null)}
      title={options.title}
      size={options.size ?? (options.multiline ? 'lg' : 'sm')}
      hideClose
      class="wl-prompt"
      data-role="prompt-sheet"
      footer={<>
        <Button variant="secondary" onClick={() => onResolve(null)} data-action="cancel">Cancel</Button>
        <Button variant="primary" onClick={() => submit()} data-action="confirm">{options.confirmLabel ?? 'Save'}</Button>
      </>}
    >
      <form onSubmit={submit as unknown as GenericEventHandler<HTMLFormElement>} class="wl-prompt__form">
        {options.message && <p class="wl-confirm__msg">{options.message}</p>}
        <TextField
          value={value}
          onInput={v => { setValue(v); if (error) setError(null) }}
          label={options.label ?? options.title}
          hideLabel={!options.label}
          placeholder={options.placeholder}
          multiline={options.multiline}
          rows={options.multiline ? 14 : undefined}
          error={error}
          autoFocus
          data-autofocus=""
        />
      </form>
    </Sheet>
  )
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

export interface ToastOptions {
  message: string
  tone?: Tone
  action?: { label: string; run: () => void }
  duration?: number
}
interface ToastItem extends ToastOptions { id: number; leaving?: boolean }
export const toasts = signal<ToastItem[]>([])
let toastSeq = 0

export function dismissToast(id: number) {
  toasts.value = toasts.value.map(t => (t.id === id ? { ...t, leaving: true } : t))
  setTimeout(() => { toasts.value = toasts.value.filter(t => t.id !== id) }, reducedMotion() ? 0 : EXIT_MS)
}

export function toast(options: ToastOptions | string): number {
  const opts = typeof options === 'string' ? { message: options } : options
  const id = ++toastSeq
  toasts.value = [...toasts.value.slice(-3), { ...opts, id }]
  const duration = opts.duration ?? (opts.action ? 6000 : 4000)
  if (duration > 0) setTimeout(() => dismissToast(id), duration)
  return id
}

const TONE_ICON: Record<Tone, IconName> = { neutral: 'info', accent: 'check', blue: 'info', orange: 'warning', red: 'warning' }

export function ToastHost() {
  const list = toasts.value
  return (
    <div class="wl-toasts" aria-live="polite">
      {list.map(t => (
        <div key={t.id} class={cx('wl-toast material', `wl-toast--${t.tone ?? 'neutral'}`, t.leaving && 'is-leaving')} role="status">
          <Icon name={TONE_ICON[t.tone ?? 'neutral']} size={18} class="wl-toast__icon" />
          <span class="wl-toast__msg">{t.message}</span>
          {t.action && <Button size="sm" variant="plain" onClick={() => { t.action!.run(); dismissToast(t.id) }}>{t.action.label}</Button>}
          <IconButton icon="close" label="Dismiss" size="sm" onClick={() => dismissToast(t.id)} />
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Floating: Menu + Popover                                            */
/* ------------------------------------------------------------------ */

function useFloating(anchor: HTMLElement | null, floating: HTMLElement | null, placement: Placement) {
  useLayoutEffect(() => {
    if (!anchor || !floating) return
    const update = () => {
      void computePosition(anchor, floating, { placement, strategy: 'fixed', middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })] })
        .then(({ x, y }) => {
          floating.style.left = `${Math.round(x)}px`
          floating.style.top = `${Math.round(y)}px`
          floating.style.opacity = '1'
        })
    }
    return autoUpdate(anchor, floating, update)
  }, [anchor, floating, placement])
}

/** Closes on pointer down outside both the floating element and its anchor. */
function useOutsideClose(anchor: HTMLElement | null, floatingGetter: () => HTMLElement | null, onClose: () => void) {
  const ref = useRef(onClose)
  ref.current = onClose
  // Read the floating element through a ref so the listener sees the latest node.
  const getRef = useRef(floatingGetter)
  getRef.current = floatingGetter
  const floating = () => getRef.current()
  useLayoutEffect(() => {
    const handler = (e: PointerEvent) => {
      const t = e.target as Node
      const f = floating()
      if (f?.contains(t) || anchor?.contains(t)) return
      // Clicks inside a higher overlay (e.g. a sheet opened from this menu) do not close it.
      const layer = (t as Element).closest?.('.wl-layer, .wl-float')
      if (layer && f && layer !== f.parentElement && Number((layer as HTMLElement).style.zIndex) > Number(f.parentElement?.style.zIndex)) return
      ref.current()
    }
    // Registered synchronously: the opening pointerdown has already fired.
    document.addEventListener('pointerdown', handler, true)
    return () => document.removeEventListener('pointerdown', handler, true)
  }, [anchor])
}

export type MenuItem =
  | { label: string; icon?: IconName; destructive?: boolean; disabled?: boolean; checked?: boolean; hint?: string; run: () => void }
  | 'separator'

export function Menu({ anchor, items, onClose, placement = 'bottom-end', label }: { anchor: HTMLElement | null; items: MenuItem[]; onClose: () => void; placement?: Placement; label?: string }) {
  const layer = useLayerElement(true, 'wl-float')
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useFloating(anchor, el, placement)
  useOutsideClose(anchor, () => el, () => closeRef.current())

  useLayoutEffect(() => {
    if (!layer) return
    const opener = document.activeElement as HTMLElement | null
    const pop = pushLayer(layer, () => closeRef.current(), false)
    return () => { pop(); if (opener && document.contains(opener) && (!document.activeElement || document.activeElement === document.body || layer.contains(document.activeElement))) opener.focus() }
  }, [layer])

  useEffect(() => {
    if (!el) return
    const first = el.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')
    first?.focus()
  }, [el])

  if (!layer) return null
  const runItem = (item: Exclude<MenuItem, 'separator'>) => {
    if (item.disabled) return
    closeRef.current()
    // Defer so focus has returned to the opener before the action opens anything new.
    setTimeout(() => item.run())
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (!el) return
    const list = Array.from(el.querySelectorAll<HTMLElement>('[role=menuitem]:not([aria-disabled=true])'))
    const i = list.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus() }
    else if (e.key === 'Tab') { e.preventDefault(); closeRef.current() }
  }
  return createPortal(
    <div ref={setEl} class="wl-menu material" role="menu" aria-label={label} style={{ opacity: 0 }} onKeyDown={onKeyDown as unknown as KeyboardEventHandler<HTMLDivElement>}>
      {items.map((item, i) => item === 'separator'
        ? <div key={`s${i}`} class="wl-menu__sep" role="separator" />
        : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={item.disabled ? 'true' : undefined}
            class={cx('wl-menu__item', item.destructive && 'is-destructive', item.disabled && 'is-disabled')}
            onClick={() => runItem(item)}
          >
            <span class="wl-menu__check">{item.checked && <Icon name="check" size={16} />}</span>
            <span class="wl-menu__label">{item.label}{item.hint && <span class="wl-menu__hint">{item.hint}</span>}</span>
            {item.icon && <Icon name={item.icon} size={17} class="wl-menu__icon" />}
          </button>
        ))}
    </div>,
    layer,
  )
}

/** IconButton that toggles a Menu. */
export function MenuButton({ items, label, icon = 'more', size = 'md', class: cls, placement, children, variant }: { items: MenuItem[] | (() => MenuItem[]); label: string; icon?: IconName; size?: 'sm' | 'md' | 'lg'; class?: string; placement?: Placement; children?: ComponentChildren; variant?: 'plain' | 'filled' }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const resolved = open ? (typeof items === 'function' ? items() : items) : []
  return (
    <>
      {children
        ? <Button ref={setAnchor as never} size={size === 'lg' ? 'md' : 'sm'} variant="secondary" class={cls} aria-haspopup="menu" aria-expanded={open ? 'true' : 'false'} onClick={() => setOpen(o => !o)}>{children}</Button>
        : <IconButton ref={setAnchor as never} icon={icon} label={label} size={size} variant={variant} class={cls} aria-haspopup="menu" aria-expanded={open ? 'true' : 'false'} onClick={(e: MouseEvent) => { e.stopPropagation(); setOpen(o => !o) }} />}
      {open && <Menu anchor={anchor} items={resolved} onClose={() => setOpen(false)} placement={placement} label={label} />}
    </>
  )
}

export function Popover({ anchor, onClose, children, placement = 'bottom-end', label, class: cls }: { anchor: HTMLElement | null; onClose: () => void; children?: ComponentChildren; placement?: Placement; label?: string; class?: string }) {
  const layer = useLayerElement(true, 'wl-float')
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useFloating(anchor, el, placement)
  useOutsideClose(anchor, () => el, () => closeRef.current())
  useLayoutEffect(() => {
    if (!layer) return
    const pop = pushLayer(layer, () => closeRef.current(), false)
    return pop
  }, [layer])
  if (!layer) return null
  return createPortal(
    <div ref={setEl} class={cx('wl-popover material', cls)} role="dialog" aria-label={label} style={{ opacity: 0 }}>{children}</div>,
    layer,
  )
}
