import type { ButtonHTMLAttributes, ComponentChildren, CSSProperties } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon, type IconName } from '../icons'
import './controls.css'

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'destructive'
export type ControlSize = 'sm' | 'md' | 'lg'

type ButtonBase = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size' | 'icon' | 'loading' | 'type'>

export interface ButtonProps extends ButtonBase {
  variant?: ButtonVariant
  size?: ControlSize
  icon?: IconName
  loading?: boolean
  disabled?: boolean
  type?: 'button' | 'submit'
  children?: ComponentChildren
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span class="wl-spinner" style={{ width: size, height: size }} aria-hidden="true" />
}

export function Button({ variant = 'secondary', size = 'md', icon, loading, disabled, type = 'button', class: cls, children, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      class={cx('wl-btn', `wl-btn--${variant}`, `wl-btn--${size}`, loading && 'is-loading', cls as string)}
      disabled={disabled || loading}
      aria-busy={loading ? 'true' : undefined}
    >
      {loading ? <Spinner size={size === 'sm' ? 12 : 16} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : size === 'lg' ? 20 : 17} /> : null}
      {children != null && <span class="wl-btn__label">{children}</span>}
    </button>
  )
}

export interface IconButtonProps extends Omit<ButtonBase, 'icon'> {
  icon: IconName
  label: string
  active?: boolean
  size?: ControlSize
  disabled?: boolean
  pressed?: boolean
  variant?: 'plain' | 'filled'
}

export function IconButton({ icon, label, active, size = 'md', pressed, variant = 'plain', class: cls, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      class={cx('wl-iconbtn', `wl-iconbtn--${size}`, `wl-iconbtn--${variant}`, active && 'is-active', cls as string)}
      aria-label={label}
      title={(rest as { title?: string }).title ?? label}
      aria-pressed={pressed === undefined ? undefined : pressed ? 'true' : 'false'}
    >
      <Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' ? 22 : 18} />
    </button>
  )
}

export interface SegmentOption<T extends string> {
  value: T
  label: string
  icon?: IconName
  disabled?: boolean
  title?: string
}

export function SegmentedControl<T extends string>({ options, value, onChange, size = 'md', ariaLabel, iconOnly, class: cls }: {
  options: SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: ControlSize
  ariaLabel: string
  iconOnly?: boolean
  class?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null)
  const index = options.findIndex(o => o.value === value)

  useLayoutEffect(() => {
    const measure = () => {
      const el = root.current?.querySelectorAll<HTMLElement>('[role=radio]')[index]
      setThumb(el ? { x: el.offsetLeft, w: el.offsetWidth } : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined' || !root.current) return
    const ro = new ResizeObserver(measure)
    ro.observe(root.current)
    return () => ro.disconnect()
  }, [index, options.length, iconOnly, options.map(o => o.label).join('|')])

  const move = (from: number, dir: number | 'first' | 'last') => {
    const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter(i => i >= 0)
    if (!enabled.length) return
    let next: number
    if (dir === 'first') next = enabled[0]
    else if (dir === 'last') next = enabled[enabled.length - 1]
    else {
      const pos = enabled.indexOf(from)
      next = enabled[(pos + dir + enabled.length) % enabled.length]
    }
    onChange(options[next].value)
    root.current?.querySelectorAll<HTMLElement>('[role=radio]')[next]?.focus()
  }

  const onKey = (e: KeyboardEvent, i: number) => {
    const map: Record<string, number | 'first' | 'last'> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' }
    const dir = map[e.key]
    if (dir === undefined) return
    e.preventDefault()
    e.stopPropagation()
    move(i, dir)
  }

  return (
    <div ref={root} class={cx('wl-seg', `wl-seg--${size}`, iconOnly && 'wl-seg--icons', cls)} role="radiogroup" aria-label={ariaLabel}>
      {thumb && index >= 0 && <span class="wl-seg__thumb" style={{ transform: `translateX(${thumb.x}px)`, width: `${thumb.w}px` }} aria-hidden="true" />}
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          data-value={o.value}
          aria-checked={o.value === value ? 'true' : 'false'}
          aria-label={iconOnly ? o.label : undefined}
          title={o.title ?? (iconOnly ? o.label : undefined)}
          tabIndex={o.value === value || (index < 0 && i === 0) ? 0 : -1}
          disabled={o.disabled}
          class={cx('wl-seg__item', o.value === value && 'is-selected')}
          onClick={() => !o.disabled && onChange(o.value)}
          onKeyDown={e => onKey(e as unknown as KeyboardEvent, i)}
        >
          {o.icon && <Icon name={o.icon} size={size === 'sm' ? 14 : 16} />}
          {!iconOnly && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  )
}

export function Slider({ min, max, step = 1, value, onInput, onCommit, format, ariaLabel, orientation = 'horizontal', disabled, class: cls, ...rest }: {
  min: number
  max: number
  step?: number
  value: number
  onInput?: (v: number) => void
  onCommit?: (v: number) => void
  format?: (v: number) => string
  ariaLabel: string
  orientation?: 'horizontal' | 'vertical'
  disabled?: boolean
  class?: string
  [key: `data-${string}`]: string | undefined
}) {
  const [dragging, setDragging] = useState(false)
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0
  const end = () => setDragging(false)
  useEffect(() => {
    if (!dragging) return
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => { window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end) }
  }, [dragging])
  return (
    <div class={cx('wl-slider', `wl-slider--${orientation}`, disabled && 'is-disabled', cls)} style={{ '--pct': `${pct}%` } as CSSProperties}>
      <input
        {...rest}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-valuetext={format ? format(value) : undefined}
        aria-orientation={orientation}
        onInput={e => onInput?.(Number((e.currentTarget as HTMLInputElement).value))}
        onChange={e => onCommit?.(Number((e.currentTarget as HTMLInputElement).value))}
        onPointerDown={() => setDragging(true)}
      />
      {dragging && format && <span class="wl-slider__bubble tnum" aria-hidden="true">{format(value)}</span>}
    </div>
  )
}

export function Toggle({ checked, onChange, label, disabled, hideLabel, class: cls, ...rest }: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
  hideLabel?: boolean
  class?: string
  [key: `data-${string}`]: string | undefined
}) {
  return (
    <label class={cx('wl-toggle', disabled && 'is-disabled', cls)}>
      {!hideLabel && <span class="wl-toggle__label">{label}</span>}
      <button
        {...rest}
        type="button"
        role="switch"
        aria-checked={checked ? 'true' : 'false'}
        aria-label={hideLabel ? label : undefined}
        disabled={disabled}
        class={cx('wl-switch', checked && 'is-on')}
        onClick={() => onChange(!checked)}
      >
        <span class="wl-switch__knob" />
      </button>
    </label>
  )
}

export interface TextFieldProps {
  value: string
  onInput?: (v: string) => void
  onCommit?: (v: string) => void
  placeholder?: string
  label?: string
  hideLabel?: boolean
  type?: string
  prefix?: ComponentChildren
  suffix?: ComponentChildren
  error?: string | null
  autoFocus?: boolean
  role?: string
  multiline?: boolean
  rows?: number
  inputMode?: string
  id?: string
  class?: string
  disabled?: boolean
  [key: `data-${string}`]: string | undefined
}

let fieldSeq = 0
export function TextField({ value, onInput, onCommit, placeholder, label, hideLabel, type = 'text', prefix, suffix, error, autoFocus, role, multiline, rows = 8, inputMode, id, class: cls, disabled, ...rest }: TextFieldProps) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const [fid] = useState(() => id ?? `wl-field-${++fieldSeq}`)
  // Layout effect: focus + select synchronously at mount, before the user can type.
  useLayoutEffect(() => {
    if (!autoFocus) return
    const el = ref.current
    if (!el) return
    el.focus()
    if (!multiline) el.select()
    // If focus was lost while a sheet was entering, take it back once (no re-select).
    const raf = requestAnimationFrame(() => { if (ref.current && document.activeElement === document.body) ref.current.focus() })
    return () => cancelAnimationFrame(raf)
  }, [])
  const common = {
    ...rest,
    id: fid,
    ref,
    value,
    placeholder,
    role,
    disabled,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': error ? `${fid}-err` : undefined,
    'aria-label': hideLabel ? label : undefined,
    onInput: (e: Event) => onInput?.((e.currentTarget as HTMLInputElement).value),
    onChange: (e: Event) => onCommit?.((e.currentTarget as HTMLInputElement).value),
  }
  return (
    <div class={cx('wl-field', error && 'has-error', multiline && 'wl-field--multi', cls)}>
      {label && !hideLabel && <label class="wl-field__label" for={fid}>{label}</label>}
      <div class="wl-field__box">
        {prefix && <span class="wl-field__affix">{prefix}</span>}
        {multiline
          ? <textarea {...(common as Record<string, unknown>)} rows={rows} spellcheck={false} />
          : <input {...(common as Record<string, unknown>)} {...({ type, inputMode } as Record<string, unknown>)} autoComplete="off" />}
        {suffix && <span class="wl-field__affix">{suffix}</span>}
      </div>
      {error && <p class="wl-field__error" id={`${fid}-err`} role="alert">{error}</p>}
    </div>
  )
}

export function Stepper({ value, onDec, onInc, decLabel, incLabel, format, disabled }: {
  value?: number | string
  onDec: () => void
  onInc: () => void
  decLabel: string
  incLabel: string
  format?: (v: number | string) => string
  disabled?: boolean
}) {
  return (
    <div class="wl-stepper">
      <button type="button" class="wl-stepper__btn" aria-label={decLabel} title={decLabel} onClick={onDec} disabled={disabled}><Icon name="minus" size={16} /></button>
      {value !== undefined && <span class="wl-stepper__value tnum">{format ? format(value) : value}</span>}
      <button type="button" class="wl-stepper__btn" aria-label={incLabel} title={incLabel} onClick={onInc} disabled={disabled}><Icon name="plus" size={16} /></button>
    </div>
  )
}

export type Tone = 'neutral' | 'accent' | 'blue' | 'orange' | 'red'
export function Badge({ tone = 'neutral', icon, children, title }: { tone?: Tone; icon?: IconName; children?: ComponentChildren; title?: string }) {
  return (
    <span class={cx('wl-badge', `wl-badge--${tone}`)} title={title}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  )
}

export function ProgressBar({ value, label }: { value?: number | null; label?: string }) {
  const known = typeof value === 'number' && isFinite(value)
  const v = known ? Math.max(0, Math.min(1, value!)) : 0
  return (
    <div
      class={cx('wl-progress', !known && 'is-indeterminate')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(v * 100) : undefined}
    >
      <span class="wl-progress__bar" style={known ? { transform: `scaleX(${v})` } : undefined} />
    </div>
  )
}

export function ProgressRing({ value, size = 22, label }: { value?: number | null; size?: number; label?: string }) {
  const known = typeof value === 'number' && isFinite(value)
  const r = (size - 4) / 2
  const circ = 2 * Math.PI * r
  const v = known ? Math.max(0, Math.min(1, value!)) : 0.25
  return (
    <svg
      class={cx('wl-ring', !known && 'is-indeterminate')}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={known ? Math.round(v * 100) : undefined}
    >
      <circle class="wl-ring__track" cx={size / 2} cy={size / 2} r={r} />
      <circle
        class="wl-ring__bar"
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke-dasharray={`${circ}`}
        stroke-dashoffset={`${circ * (1 - v)}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  )
}
