/**
 * Browser half: the "Network proxy" section in Settings. It reads the
 * plugin's own entry (`dsh-proxy`) through `remote.settings.describe()`,
 * lists providers through `remote.llm`, and writes with
 * `remote.settings.mutate()`. The host applies the edit as a volatile update,
 * so it reaches the next request without a restart.
 *
 * Built by tsdown into `client/client.js` in the ModuleLoader format; React is
 * the only import taken from the host's module table.
 */
import * as React from 'react'
import { ACCENT, ACCENT_INK, AccentPicker, installAccent } from './accent.ts'
import { ModelPicker } from './model-picker.ts'
import { ProviderPicker } from './provider-picker.ts'
import { Select, selectCss } from './select.ts'
import { en, zh, type LocaleKey } from './locales.ts'
import { navIcon } from './nav-icon.ts'
import {
  draftFrom, isProviderId, providerRows, settingsFrom, validate, globalHint,
  type Draft, type ModelCatalogEntry, type ProviderChoice, type ProviderRow,
} from './model.ts'

/** The Loader entry id this page edits; see cordis.patch.yml. */
export const ENTRY_ID = 'dsh-proxy'
const NS = 'settings.dshProxy'

type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: { code?: string; message: string } }

interface NamespaceView { ns: string; value: unknown; revision: number }

interface ClientContext {
  effect(execute: () => (() => void) | void, label?: string): void
  slots: {
    inject(name: string, register: () => unknown): void
    register(meta: Record<string, unknown>, render: (props: any) => unknown): unknown
  }
  locale?: {
    register(ns: string, dictionaries: Record<string, Record<string, string>>): () => void
    bind(ns: string): (key: string) => string
  }
  remote: {
    $on?(event: string, listener: (...args: unknown[]) => void): () => void
    settings: {
      describe(): Promise<RemoteResult<{ writable: boolean; namespaces: NamespaceView[] }>>
      mutate(ns: string, ops: { op: 'set' | 'unset'; path: string[]; value?: unknown }[], expectedRevision?: number): Promise<RemoteResult<unknown>>
    }
    llm: {
      listProviders(): Promise<RemoteResult<{ id: string; name?: string }[]>>
      listConfigurableProviders(): Promise<RemoteResult<{ provider: string; displayName?: string }[]>>
    }
  }
}

type T = (key: LocaleKey) => string

interface Api {
  load(): Promise<{ writable: boolean; view: NamespaceView | undefined; providers: ProviderRow[]; suggestions: ProviderRow[] }>
  detect(): Promise<{ url: string; source: string } | null>
  listModels(provider: string): Promise<{ models: ModelCatalogEntry[]; error?: string }>
  save(draft: Draft, revision: number): Promise<void>
  subscribe(listener: () => void): () => void
  t: T
}

const h = React.createElement

const S: Record<string, React.CSSProperties> = {
  page: { display: 'grid', gap: 20, maxWidth: 880, paddingBottom: 32, color: 'var(--dsw-alias-label-primary, inherit)' },
  title: { margin: 0, fontSize: 20, fontWeight: 600 },
  subtitle: { margin: '6px 0 0', fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary, #666)' },
  card: { display: 'grid', gap: 14, padding: 16, borderRadius: 'var(--dsw-radius-lg, 12px)', border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.25))' },
  cardTitle: { margin: 0, fontSize: 15, fontWeight: 600 },
  hint: { margin: 0, fontSize: 12, lineHeight: 1.55, color: 'var(--dsw-alias-label-tertiary, #888)' },
  label: { display: 'grid', gap: 6, fontSize: 13, fontWeight: 500 },
  input: { boxSizing: 'border-box', width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: 'var(--dsw-radius-md, 8px)', border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', fontFamily: 'var(--ds-font-family-code, monospace)' },
  row: { display: 'grid', gridTemplateColumns: '28px minmax(100px, 1fr) 200px minmax(160px, 1.4fr)', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.15))' },
  providerName: { fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' },
  providerId: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)', fontFamily: 'var(--ds-font-family-code, monospace)' },
  error: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary, #d33)' },
  ok: { fontSize: 12, color: 'var(--dsw-alias-state-success-primary, #2a2)' },
  toggle: { display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' },
  actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
  primary: { padding: '7px 16px', fontSize: 13, borderRadius: 'var(--dsw-radius-md, 8px)', border: `1px solid ${ACCENT}`, background: ACCENT, color: ACCENT_INK, cursor: 'pointer' },
  secondary: { padding: '7px 14px', fontSize: 13, borderRadius: 'var(--dsw-radius-md, 8px)', border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', cursor: 'pointer' },
  addRow: { display: 'flex', gap: 8, flexWrap: 'wrap' },
  expandButton: { width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', borderRadius: 'var(--dsw-radius-md, 8px)' },
  badge: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)', whiteSpace: 'nowrap' },
  cardHeader: { display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  panel: { display: 'grid', gap: 2, margin: '2px 0 10px 16px', padding: '10px 12px', borderRadius: 'var(--dsw-radius-md, 8px)', background: 'rgba(127,127,127,.05)' },
  // minmax(0, …) on every track: the settings column is narrow, and fixed
  // minimums here pushed the delete button past the panel edge.
  exceptionRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1.3fr) 28px', gap: 10, alignItems: 'center', padding: '6px 0' },
  modelId: { fontSize: 12, fontFamily: 'var(--ds-font-family-code, monospace)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tag: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' },
  deleteButton: { width: 28, height: 28, padding: 0, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 15, borderRadius: 'var(--dsw-radius-md, 8px)' },
}

function ProxySection({ api }: { api: Api }) {
  const { t } = api
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = React.useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [writable, setWritable] = React.useState(false)
  const [view, setView] = React.useState<NamespaceView | undefined>(undefined)
  const [providers, setProviders] = React.useState<ProviderRow[]>([])
  const [suggestions, setSuggestions] = React.useState<ProviderRow[]>([])
  const [draft, setDraft] = React.useState<Draft>(() => draftFrom(undefined))
  const [dirty, setDirty] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [newId, setNewId] = React.useState('')
  const [system, setSystem] = React.useState<{ url: string; source: string } | null>(null)
  const [detectError, setDetectError] = React.useState(false)
  const [detectForbidden, setDetectForbidden] = React.useState(false)
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})
  const [providerFilter, setProviderFilter] = React.useState('')
  const [modelInputs, setModelInputs] = React.useState<Record<string, string>>({})
  const [newModelChoices, setNewModelChoices] = React.useState<Record<string, 'proxy' | 'direct' | 'system'>>({})
  const [catalogs, setCatalogs] = React.useState<Record<string, { status: 'loading' | 'ready' | 'error'; models: ModelCatalogEntry[]; error?: string }>>({})
  const refreshSystem = React.useCallback(async () => {
    try { setSystem(await api.detect()); setDetectError(false); setDetectForbidden(false) } catch (error) {
      setDetectError(true)
      setDetectForbidden(error instanceof Error && error.message === DETECT_FORBIDDEN)
    }
  }, [api])
  const detectText = detectForbidden ? t('detectForbidden') : t('detectFailed')
  // Proxy-mode entries reuse the global proxy; show what that resolves to.
  const globalProxyText = draft.global.mode === 'system'
    ? (detectError ? detectText : system ? `${t('detected')}${system.url}` : t('notDetected'))
    : draft.global.url
  const needsSystem = (draft.global.enabled && draft.global.mode === 'system')
    || Object.values(draft.providers).some(entry => entry.choice === 'system' || Object.values(entry.models).some(model => model.choice === 'system'))
  React.useEffect(() => {
    if (!needsSystem) return
    void refreshSystem()
    const timer = setInterval(() => { void refreshSystem() }, 30_000)
    return () => clearInterval(timer)
  }, [needsSystem, refreshSystem])
  const dirtyRef = React.useRef(false)
  // dirtyRef mirrors `dirty` on event paths only (load/edit/save/reset
  // below); assigning it during render would make the load callback's
  // stale-draft guard depend on render timing.

  const load = React.useCallback(async (resetDraft: boolean) => {
    try {
      const result = await api.load()
      setWritable(result.writable)
      setView(result.view)
      setProviders(result.providers)
      setSuggestions(result.suggestions)
      if (resetDraft || !dirtyRef.current) {
        setDraft(draftFrom(result.view?.value))
        setDirty(false)
        dirtyRef.current = false
      }
      setStatus('ready')
    } catch (error) {
      setStatus('error')
      setMessage({ kind: 'error', text: t('loadFailed') + (error as Error).message })
    }
  }, [api, t])

  React.useEffect(() => {
    void load(true)
    return api.subscribe(() => { void load(false) })
  }, [api, load])

  const errors = validate(draft)
  const hint = globalHint(draft)
  const edit = (update: (next: Draft) => void) => {
    setDraft(previous => {
      const next: Draft = structuredClone(previous)
      update(next)
      return next
    })
    setDirty(true)
    dirtyRef.current = true
    setMessage(null)
  }

  const loadCatalog = React.useCallback(async (providerId: string) => {
    const current = catalogs[providerId]
    if (current?.status === 'ready' || current?.status === 'loading') return
    setCatalogs(previous => ({ ...previous, [providerId]: { status: 'loading', models: [] } }))
    try {
      const result = await api.listModels(providerId)
      setCatalogs(previous => ({ ...previous, [providerId]: result.error === undefined
        ? { status: 'ready', models: result.models }
        : { status: 'error', models: [], error: result.error } }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setCatalogs(previous => ({ ...previous, [providerId]: { status: 'error', models: [], error: message === DETECT_FORBIDDEN ? t('detectForbidden') : message } }))
    }
  }, [api, catalogs, t])

  const addModelException = (providerId: string, raw: string) => {
    const modelId = raw.trim()
    if (modelId === '') return
    const existing = draft.providers[providerId]?.models[modelId]
    if (existing !== undefined && existing.choice !== 'global') return
    const choice = newModelChoices[providerId] ?? 'direct'
    edit(next => {
      const provider = next.providers[providerId] ?? { choice: 'global' as const, url: '', models: {} }
      next.providers[providerId] = provider
      provider.models[modelId] = { choice, url: '', models: {} }
    })
    setModelInputs(previous => ({ ...previous, [providerId]: '' }))
  }

  const save = async () => {
    if (view === undefined || Object.keys(errors).length > 0) return
    setSaving(true)
    try {
      await api.save(draft, view.revision)
      setMessage({ kind: 'ok', text: t('saved') })
      setDirty(false)
      dirtyRef.current = false
      await load(true)
    } catch (error) {
      setMessage({ kind: 'error', text: t('saveFailed') + (error as Error).message })
    } finally {
      setSaving(false)
    }
  }

  if (status === 'loading') return h('div', { style: S.page }, t('loading'))
  const disabled = !writable || view === undefined || saving

  const shown = [...providers]
  for (const id of Object.keys(draft.providers)) if (!shown.some(row => row.id === id)) shown.push({ id, name: id })

  const choiceOf = (id: string): ProviderChoice => draft.providers[id]?.choice ?? 'global'

  const filterText = providerFilter.trim().toLowerCase()
  const filteredShown = filterText === '' ? shown : shown.filter(row => {
    if (row.name.toLowerCase().includes(filterText) || row.id.toLowerCase().includes(filterText)) return true
    return Object.keys(draft.providers[row.id]?.models ?? {}).some(modelId => modelId.toLowerCase().includes(filterText))
  })

  return h('div', { style: S.page },
    h('style', null, selectCss),
    h('div', null,
      h('h2', { style: S.title }, t('title')),
      h('p', { style: S.subtitle }, t('subtitle')),
    ),
    view === undefined ? h('div', { style: S.error }, t('notMounted')) : null,
    view !== undefined && !writable ? h('div', { style: S.error }, t('readOnly')) : null,

    // Global proxy
    h('section', { style: S.card },
      h('h3', { style: S.cardTitle }, t('globalTitle')),
      h('p', { style: S.hint }, t('globalHint')),
      h('div', { style: S.label },
        t('proxyMode'),
        h(Select, {
          label: t('proxyMode'), disabled,
          value: !draft.global.enabled ? 'off' : draft.global.mode === 'system' ? 'system' : 'proxy',
          options: [{ value: 'off', label: t('off') }, { value: 'system', label: t('system') }, { value: 'proxy', label: t('manual') }],
          onChange: (value: string) => edit(next => { next.global.enabled = value !== 'off'; next.global.mode = value === 'system' ? 'system' : 'proxy' }),
        }),
      ),
      draft.global.enabled && draft.global.mode === 'system' ? h('div', { style: S.actions },
        h('span', { style: detectError ? S.error : S.hint, role: 'status' }, detectError ? detectText : system ? `${t('detected')}${system.url} (${system.source})` : t('notDetected')),
        h('button', { type: 'button', style: S.secondary, onClick: () => { void refreshSystem() } }, t('refresh')),
      ) : null,
      draft.global.mode !== 'system' ? h('label', { style: S.label },
        t('proxyUrl'),
        h('input', {
          style: S.input, value: draft.global.url, placeholder: t('proxyUrlPlaceholder'), disabled, spellCheck: false,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => { const value = event.target.value; edit(next => { next.global.url = value }) },
        }),
        hint === undefined ? null : h('span', { style: S.error }, hint),
      ) : null,
      h('label', { style: S.label },
        t('noProxy'),
        h('textarea', {
          style: { ...S.input, minHeight: 64, resize: 'vertical' }, value: draft.global.noProxyText, disabled, spellCheck: false,
          onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { const value = event.target.value; edit(next => { next.global.noProxyText = value }) },
        }),
        h('span', { style: S.hint }, t('noProxyHint')),
      ),
    ),

    // Per-provider proxy
    h('section', { style: S.card },
      h('div', { style: S.cardHeader },
        h('h3', { style: S.cardTitle }, t('providersTitle')),
        h('input', {
          style: { ...S.input, width: 220 }, value: providerFilter, placeholder: t('providerFilterPlaceholder'),
          disabled, spellCheck: false, 'aria-label': t('providerFilterPlaceholder'),
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setProviderFilter(event.target.value),
        }),
      ),
      h('p', { style: S.hint }, t('providersHint')),
      shown.length === 0 ? h('p', { style: S.hint }, t('noProviders')) : null,
      shown.length > 0 && filteredShown.length === 0 ? h('p', { style: S.hint }, t('noProviderMatches')) : null,
      ...filteredShown.map(row => {
        const models = draft.providers[row.id]?.models ?? {}
        const isOpen = expanded[row.id] === true
        const exceptionCount = Object.values(models).filter(model => model.choice !== 'global').length
        const catalog = catalogs[row.id]
        const taken = new Set(Object.entries(models).filter(([, model]) => model.choice !== 'global').map(([modelId]) => modelId))
        const newModelText = modelInputs[row.id] ?? ''
        const newModelId = newModelText.trim()
        const catalogErrorText = catalog?.error === undefined ? t('modelCatalogFailed')
          : catalog.error === t('detectForbidden') ? catalog.error
          : `${t('modelCatalogFailed')}（${catalog.error}）`
        return h(React.Fragment, { key: row.id },
          h('div', { style: S.row },
            h('button', {
              type: 'button', style: S.expandButton, disabled,
              'aria-expanded': isOpen, 'aria-label': isOpen ? t('collapseProvider') : t('expandProvider'),
              onClick: () => setExpanded(previous => ({ ...previous, [row.id]: !previous[row.id] })),
            }, h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', style: { transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' } },
              h('path', { d: 'M6 9l6 6 6-6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
            h('div', null,
              h('div', { style: S.providerName, title: row.name }, row.name,
                exceptionCount > 0 ? h('span', { style: { ...S.badge, marginLeft: 8 } }, `${exceptionCount} ${t(exceptionCount === 1 ? 'modelException' : 'modelExceptions')}`) : null),
              h('div', { style: S.providerId }, row.id),
            ),
            h(Select, {
              label: `${row.name} ${t('proxyMode')}`, value: choiceOf(row.id), disabled,
              options: [{ value: 'global', label: t('followGlobal') }, { value: 'system', label: t('system') }, { value: 'proxy', label: t('useProxy') }, { value: 'direct', label: t('direct') }],
              onChange: (value: string) => {
                const choice = value as ProviderChoice
                edit(next => { next.providers[row.id] = { choice, url: next.providers[row.id]?.url ?? '', models: next.providers[row.id]?.models ?? {} } })
              },
            }),
            h('div', null,
              choiceOf(row.id) === 'proxy' ? h('span', { style: S.hint }, globalProxyText) : null,
              choiceOf(row.id) === 'system' ? h('span', { style: detectError ? S.error : S.hint }, detectError ? detectText : system ? `${t('detected')}${system.url}` : t('notDetected')) : null,
              errors[row.id] === undefined ? null : h('div', { style: S.error }, t('invalid') + errors[row.id]),
            ),
          ),
          isOpen ? h('div', { style: S.panel },
            h('p', { style: S.hint }, t('modelExceptionsHint')),
            ...Object.entries(models).sort(([a], [b]) => a.localeCompare(b)).map(([modelId, entry]) => {
              const modelError = errors[`${row.id}/${modelId}`]
              const notInCatalog = catalog?.status === 'ready' && !catalog.models.some(item => item.id === modelId)
              return h(React.Fragment, { key: modelId },
                h('div', { style: S.exceptionRow },
                  h('div', { style: S.modelId, title: modelId }, modelId,
                    notInCatalog ? h('span', { style: { ...S.tag, marginLeft: 8 } }, t('modelNotInCatalog')) : null),
                  h(Select, {
                    label: `${modelId} ${t('proxyMode')}`, value: entry.choice, disabled,
                    options: [{ value: 'global', label: t('followProvider') }, { value: 'system', label: t('system') }, { value: 'proxy', label: t('useProxy') }, { value: 'direct', label: t('direct') }],
                    onChange: (value: string) => {
                      const choice = value as ProviderChoice
                      edit(next => {
                        const provider = next.providers[row.id]
                        if (provider === undefined) return
                        if (choice === 'global') delete provider.models[modelId]
                        else {
                          const current = provider.models[modelId]
                          provider.models[modelId] = { choice, url: current?.url ?? '', models: {} }
                        }
                      })
                    },
                  }),
                  h('div', null,
                    entry.choice === 'proxy' ? h('span', { style: S.hint }, globalProxyText) : null,
                    entry.choice === 'system' ? h('span', { style: detectError ? S.error : S.hint }, detectError ? detectText : system ? `${t('detected')}${system.url}` : t('notDetected')) : null,
                    entry.choice === 'direct' ? h('span', { style: S.hint }, t('directHint')) : null,
                    entry.choice === 'global' ? h('span', { style: S.hint }, t('followProvider')) : null,
                  ),
                  h('button', {
                    type: 'button', style: S.deleteButton, disabled, 'aria-label': `${t('deleteModelException')}: ${modelId}`,
                    onClick: () => edit(next => { const provider = next.providers[row.id]; if (provider !== undefined) delete provider.models[modelId] }),
                  }, '×'),
                ),
                modelError === undefined ? null : h('div', { style: { ...S.error, marginLeft: 8 } }, t('invalid') + modelError),
              )
            }),
            Object.keys(models).length === 0 ? h('p', { style: S.hint }, t('noModelExceptions')) : null,
            h('div', { style: S.addRow },
              h(ModelPicker, {
                value: newModelText, disabled, placeholder: t('modelId'), label: `${row.name} ${t('modelId')}`,
                options: catalog?.models ?? [], taken,
                loading: catalog?.status === 'loading', loadFailed: catalog?.status === 'error',
                footerText: catalog?.status === 'ready' && catalog.models.length > 0 ? `${catalog.models.length} ${t(catalog.models.length === 1 ? 'model' : 'models')} · ${t('modelCatalogFooter')}` : undefined,
                loadingText: t('modelCatalogLoading'), failedText: catalogErrorText,
                emptyText: t('modelCatalogEmpty'), takenText: t('modelAlreadySet'),
                onChange: text => setModelInputs(previous => ({ ...previous, [row.id]: text })),
                onSubmit: text => addModelException(row.id, text),
                onOpen: () => void loadCatalog(row.id),
              }),
              h(Select, {
                label: `${row.name} ${t('proxyMode')}`, disabled, value: newModelChoices[row.id] ?? 'direct',
                options: [{ value: 'system', label: t('system') }, { value: 'proxy', label: t('useProxy') }, { value: 'direct', label: t('direct') }],
                onChange: (value: string) => setNewModelChoices(previous => ({ ...previous, [row.id]: value as 'proxy' | 'direct' | 'system' })),
              }),
              h('button', {
                type: 'button', style: S.secondary, disabled: disabled || newModelId === '' || taken.has(newModelId),
                onClick: () => addModelException(row.id, newModelText),
              }, t('addModelException')),
            ),
          ) : null,
        )
      }),
      h('div', { style: S.addRow },
        h(ProviderPicker, {
          value: newId, placeholder: t('addProviderPlaceholder'), label: t('addProvider'), disabled,
          options: suggestions.filter(row => !shown.some(item => item.id === row.id)),
          onChange: setNewId,
        }),
        h('button', {
          type: 'button', style: S.secondary, disabled: disabled || !isProviderId(newId) || shown.some(row => row.id === newId),
          onClick: () => { const id = newId; edit(next => { next.providers[id] = { choice: 'proxy', url: '', models: {} } }); setNewId('') },
        }, t('add')),

      ),
    ),

    h('div', { style: S.actions },
      h('button', {
        type: 'button', style: { ...S.primary, opacity: disabled || !dirty || Object.keys(errors).length > 0 ? 0.5 : 1 },
        disabled: disabled || !dirty || Object.keys(errors).length > 0, onClick: () => { void save() },
      }, saving ? t('saving') : t('save')),
      h('button', {
        type: 'button', style: S.secondary, disabled: !dirty || saving,
        onClick: () => { setDraft(draftFrom(view?.value)); setDirty(false); dirtyRef.current = false; setMessage(null) },
      }, t('discard')),
      dirty ? h('span', { style: S.hint }, t('unsaved')) : null,
      message === null ? null : h('span', { style: message.kind === 'ok' ? S.ok : S.error }, message.text),
    ),

    h(AccentPicker, { label: t('accent'), names: { orange: t('accentOrange'), blue: t('accentBlue'), black: t('accentBlack') } }),
  )
}

function unwrap<V>(result: RemoteResult<V>): V {
  if (result.ok) return result.value
  throw new Error(result.error.message)
}

const DETECT_FORBIDDEN = 'SYSTEM_PROXY_FORBIDDEN'

function createApi(ctx: ClientContext, t: T): Api {
  return {
    t,
    async detect() {
      const response = await fetch('/api/dsh-proxy/proxy-status', { method: 'POST', credentials: 'same-origin' })
      if (response.status === 403) throw new Error(DETECT_FORBIDDEN)
      if (!response.ok) throw new Error('System proxy detection unavailable')
      return unwrap(await response.json() as RemoteResult<{ system: { url: string; source: string } | null }>).system
    },
    async listModels(provider: string) {
      const response = await fetch('/api/dsh-proxy/provider-models', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider }),
      })
      if (response.status === 403) throw new Error(DETECT_FORBIDDEN)
      const result = await response.json().catch(() => undefined) as RemoteResult<{ models: ModelCatalogEntry[]; error?: string }> | undefined
      if (result === undefined) throw new Error('Model list unavailable')
      return unwrap(result)
    },
    async load() {
      const [described, registered, declared] = await Promise.all([
        ctx.remote.settings.describe(),
        ctx.remote.llm.listProviders().catch(() => ({ ok: true, value: [] }) as RemoteResult<{ id: string; name?: string }[]>),
        ctx.remote.llm.listConfigurableProviders().catch(() => ({ ok: true, value: [] }) as RemoteResult<{ provider: string; displayName?: string }[]>),
      ])
      const settings = unwrap(described)
      const view = settings.namespaces.find(item => item.ns === ENTRY_ID)
      const configured = Object.keys(draftFrom(view?.value).providers)
      const { rows, suggestions } = providerRows(registered.ok ? registered.value : [], declared.ok ? declared.value : [], configured)
      return { writable: settings.writable, view, providers: rows, suggestions }
    },
    async save(draft, revision) {
      const next = settingsFrom(draft)
      unwrap(await ctx.remote.settings.mutate(ENTRY_ID, [
        { op: 'set', path: ['global'], value: next.global },
        { op: 'set', path: ['providers'], value: next.providers },
      ], revision))
    },
    subscribe(listener) {
      return ctx.remote.$on?.('settings/document-updated', (ns) => { if (ns === ENTRY_ID) listener() }) ?? (() => {})
    },
  }
}

export const inject = ['slots', 'locale', 'remote', 'remote:settings', 'remote:llm']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => installAccent(), 'dsh-proxy: accent colour')
  let t: T = key => zh[key]
  if (ctx.locale !== undefined) {
    const locale = ctx.locale
    ctx.effect(() => locale.register(NS, { zh, en }), 'dsh-proxy: dictionaries')
    const bound = locale.bind(NS)
    t = key => bound(key)
  } else if (typeof navigator !== 'undefined' && !navigator.language.startsWith('zh')) {
    t = key => en[key]
  }
  const api = createApi(ctx, t)
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'dsh-proxy',
    order: 60,
    label: () => t('nav'),
  }, () => h(ProxySection, { api })))
  // The settings shell renders this slot beside the section label when a
  // registration id matches the section id; on shells without the slot the
  // registration never renders and the default glyph stays.
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'dsh-proxy',
  }, navIcon))
}
