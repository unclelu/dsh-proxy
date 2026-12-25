import * as React from 'react'
import type { ModelCatalogEntry } from './model.ts'
const h = React.createElement

/**
 * Editable model-id suggestions with lazy catalog loading. Mirrors the
 * provider picker's floating menu; adds Home/End from the mode Select and
 * submit semantics for adding an exception.
 */
export function ModelPicker({ value, options, taken, disabled, label, placeholder, loading, loadFailed, footerText, loadingText, failedText, emptyText, takenText, onChange, onSubmit, onOpen }: {
  value: string
  options: readonly ModelCatalogEntry[]
  /** Model ids that already have an exception: shown greyed out and unselectable. */
  taken: ReadonlySet<string>
  disabled: boolean
  label: string
  placeholder: string
  loading: boolean
  loadFailed: boolean
  footerText?: string
  loadingText: string
  failedText: string
  emptyText: string
  takenText: string
  onChange(value: string): void
  onSubmit(value: string): void
  onOpen(): void
}) {
  const id = React.useId()
  const input = React.useRef<HTMLInputElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const [pos, setPos] = React.useState<React.CSSProperties>({})
  const query = value.trim().toLowerCase()
  const filtered = options.filter(row => row.id.toLowerCase().includes(query) || row.name.toLowerCase().includes(query))
  const visible = open && !disabled
  const selectable = filtered.map((row, i) => taken.has(row.id) ? -1 : i).filter(i => i >= 0)
  const place = React.useCallback(() => {
    const r = input.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < Math.min(filtered.length * 34 + 8, 220) && above > below
    const width = Math.min(Math.max(r.width, 200), 440, window.innerWidth - 16)
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width,
      maxHeight: Math.max(0, Math.min(280, (up ? above : below) - 4)),
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
  }, [filtered.length])
  React.useEffect(() => {
    if (!visible) return
    place()
    const pointer = (e: PointerEvent) => {
      if (!list.current?.contains(e.target as Node) && !input.current?.contains(e.target as Node)) setOpen(false)
    }
    const scroll = (e: Event) => { if (!list.current?.contains(e.target as Node)) place() }
    document.addEventListener('pointerdown', pointer, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', place)
    }
  }, [visible, place])
  React.useEffect(() => {
    if (visible && active >= 0) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [visible, active])
  const openMenu = () => { if (disabled) return; place(); setOpen(true); onOpen() }
  const choose = (index: number) => {
    const row = filtered[index]
    if (disabled || row === undefined || taken.has(row.id)) return
    onChange(row.id)
    setOpen(false)
    setActive(-1)
    input.current?.focus()
  }
  const move = (dir: 1 | -1) => {
    if (selectable.length === 0) { setActive(-1); return }
    const at = selectable.indexOf(active)
    setActive(at < 0
      ? (dir > 0 ? selectable[0]! : selectable[selectable.length - 1]!)
      : selectable[(at + dir + selectable.length) % selectable.length]!)
  }
  const statusText = loading && filtered.length === 0 ? loadingText
    : loadFailed && filtered.length === 0 ? failedText
    : !loading && filtered.length === 0 ? emptyText
    : undefined
  return h('div', { style: { flex: '1 1 150px', minWidth: 0 } },
    h('input', {
      ref: input, className: 'dshp-select', value, disabled, placeholder, spellCheck: false, autoComplete: 'off',
      role: 'combobox', 'aria-label': label, 'aria-autocomplete': 'list', 'aria-expanded': visible,
      'aria-controls': visible ? `${id}-list` : undefined,
      'aria-activedescendant': visible && active >= 0 ? `${id}-${active}` : undefined,
      style: { cursor: 'text', fontFamily: 'var(--ds-font-family-code, monospace)' },
      onFocus: openMenu, onClick: openMenu,
      onBlur: () => { setOpen(false); setActive(-1) },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => { onChange(e.target.value); setActive(-1); setOpen(true); onOpen() },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') { e.preventDefault(); setOpen(false); setActive(-1) }
        else if (e.key === 'Tab') setOpen(false)
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); place(); setOpen(true); onOpen()
          move(e.key === 'ArrowDown' ? 1 : -1)
        } else if (e.key === 'Home' || e.key === 'End') {
          if (!visible) return
          e.preventDefault()
          setActive(selectable.length === 0 ? -1 : e.key === 'Home' ? selectable[0]! : selectable[selectable.length - 1]!)
        } else if (e.key === 'Enter') {
          e.preventDefault()
          // Highlighted unsaved entry different from the text: fill only. When
          // the highlight equals the typed text (or nothing is highlighted), submit.
          const highlighted = visible && active >= 0 ? filtered[active] : undefined
          if (highlighted !== undefined && highlighted.id !== value) choose(active)
          else onSubmit(value)
        }
      },
    }),
    visible ? h('div', { ref: list, id: `${id}-list`, role: 'listbox', 'aria-label': label, className: 'dshp-menu', style: pos },
      statusText !== undefined ? h('div', { className: 'dshp-option', style: { color: 'var(--dsw-alias-label-tertiary, #888)', cursor: 'default' } }, statusText) : null,
      ...filtered.map((row, i) => {
        const isTaken = taken.has(row.id)
        return h('div', {
          key: row.id, id: `${id}-${i}`, role: 'option', 'aria-selected': row.id === value, 'aria-disabled': isTaken || undefined,
          'data-index': i, 'data-active': !isTaken && i === active, className: 'dshp-option',
          style: isTaken ? { opacity: 0.45, cursor: 'default' } : undefined,
          onPointerMove: () => { if (!isTaken) setActive(i) },
          onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
          onClick: () => choose(i),
        }, h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--ds-font-family-code, monospace)' }, title: row.id }, row.name === row.id ? row.id : `${row.id} · ${row.name}`),
        isTaken ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' } }, takenText)
          : row.id === value ? h('span', { 'aria-hidden': true }, '✓') : null)
      }),
      footerText === undefined ? null : h('div', { style: { padding: '6px 8px 2px', fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' } }, footerText)) : null)
}
