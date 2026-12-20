import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'

import { connectedModelProviders } from '../model-state'
import type {
  Bootstrap,
  CatalogStatus,
  FormField,
  IntegrationInfo,
  IntegrationMethod,
  LocalRuntime,
  ModelInfo,
  OAuthAttempt,
  ProviderInfo,
} from '../types'
import { LOCAL_MODELS_PROVIDER_ID, sanitizeError } from '../utils'
import { motionDuration } from './Presence'
import { ProviderLogo } from './ProviderLogo'

type ConnectModelPanelProps = {
  models: ModelInfo[]
  providers: ProviderInfo[]
  integrations: IntegrationInfo[]
  localRuntimes: LocalRuntime[]
  catalogStatus?: CatalogStatus
  onRefresh: () => Promise<void>
  onConnected: (snapshot: Bootstrap) => void
}

const RUNTIME_LINKS: Record<string, string> = {
  ollama: 'https://ollama.com/download',
  lmstudio: 'https://lmstudio.ai/',
  vllm: 'https://docs.vllm.ai/en/latest/getting_started/installation.html',
}

function isFieldActive(field: FormField, answers: Record<string, any>): boolean {
  if (!field.when || field.when.length === 0) return true
  return field.when.every((condition) => {
    const value = answers[condition.key]
    if (value === undefined) return false
    if (condition.op === 'eq') {
      return Array.isArray(value) ? value.includes(condition.value) : value === condition.value
    }
    return Array.isArray(value) ? !value.includes(condition.value) : value !== condition.value
  })
}

function initialAnswers(fields: FormField[] | null | undefined): Record<string, any> {
  const out: Record<string, any> = {}
  for (const field of fields ?? []) {
    if (field.default !== undefined) out[field.key] = field.default
  }
  return out
}

function buildAnswers(fields: FormField[] | null | undefined, answers: Record<string, any>): Record<string, any> | undefined {
  const out: Record<string, any> = {}
  for (const field of fields ?? []) {
    const value = answers[field.key]
    if (field.hidden) {
      if (value !== undefined) out[field.key] = value
      else if (field.default !== undefined) out[field.key] = field.default
      continue
    }
    if (!isFieldActive(field, answers)) continue
    if (value === undefined || value === '') continue
    out[field.key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function FormFields({
  fields,
  answers,
  onChange,
}: {
  fields: FormField[] | null | undefined
  answers: Record<string, any>
  onChange: (key: string, value: any) => void
}) {
  const visible = (fields ?? []).filter((field) => !field.hidden && isFieldActive(field, answers))
  if (visible.length === 0) return null
  return (
    <div className="form-fields">
      {visible.map((field) => {
        const value = answers[field.key] ?? field.default ?? ''
        const label = field.title || field.key
        if (field.type === 'boolean') {
          return (
            <label className="checkbox-field" key={field.key}>
              <input
                type="checkbox"
                checked={Boolean(answers[field.key] ?? field.default)}
                onChange={(event) => onChange(field.key, event.target.checked)}
              />
              <span>
                <span className="field-label">{label}</span>
                {field.description ? <span className="field-desc">{field.description}</span> : null}
              </span>
            </label>
          )
        }
        if (field.type === 'multiselect') {
          const selected: string[] = Array.isArray(answers[field.key])
            ? answers[field.key]
            : Array.isArray(field.default)
              ? (field.default as string[])
              : []
          return (
            <div className="field-block" key={field.key}>
              <span className="field-label">{label}</span>
              {field.description ? <span className="field-desc">{field.description}</span> : null}
              <div className="multiselect-options">
                {(field.options ?? []).map((option) => {
                  const checked = selected.includes(option.value)
                  return (
                    <label className="checkbox-field" key={option.value}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...selected, option.value]
                            : selected.filter((item) => item !== option.value)
                          onChange(field.key, next)
                        }}
                      />
                      <span>
                        <span className="field-label">{option.label}</span>
                        {option.description ? <span className="field-desc">{option.description}</span> : null}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        }
        if (field.type === 'external') {
          return (
            <div className="field-block" key={field.key}>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => {
                  if (field.url) void window.codeon.openExternal(field.url)
                }}
              >
                <ExternalLink size={13} />
                {label}
              </button>
              {field.description ? <span className="field-desc">{field.description}</span> : null}
            </div>
          )
        }
        if (field.type === 'string' && field.options && field.options.length > 0) {
          return (
            <label className="field-block" key={field.key}>
              <span className="field-label">
                {label}
                {field.required ? ' *' : ''}
              </span>
              {field.description ? <span className="field-desc">{field.description}</span> : null}
              <select
                className="text-input"
                value={String(value)}
                onChange={(event) => onChange(field.key, event.target.value)}
              >
                {!field.required ? <option value="">Default</option> : null}
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )
        }
        const inputType =
          field.type === 'number' || field.type === 'integer'
            ? 'number'
            : field.format === 'email'
              ? 'email'
              : 'text'
        return (
          <label className="field-block" key={field.key}>
            <span className="field-label">
              {label}
              {field.required ? ' *' : ''}
            </span>
            {field.description ? <span className="field-desc">{field.description}</span> : null}
            <input
              className="text-input"
              type={inputType}
              value={String(value)}
              placeholder={field.placeholder}
              onChange={(event) => {
                if (field.type === 'number' || field.type === 'integer') {
                  const parsed = event.target.value === '' ? '' : Number(event.target.value)
                  onChange(field.key, parsed)
                } else {
                  onChange(field.key, event.target.value)
                }
              }}
            />
          </label>
        )
      })}
    </div>
  )
}

export function ConnectModelPanel({
  models,
  providers,
  integrations,
  localRuntimes,
  catalogStatus = 'ready',
  onRefresh,
  onConnected,
}: ConnectModelPanelProps) {
  const [query, setQuery] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('')
  const [customKey, setCustomKey] = useState('')
  const [customModels, setCustomModels] = useState('')
  const [customBusy, setCustomBusy] = useState(false)
  const [customFetching, setCustomFetching] = useState(false)
  const [customError, setCustomError] = useState<string | null>(null)
  const [customMessage, setCustomMessage] = useState<string | null>(null)
  const [removingCustomId, setRemovingCustomId] = useState<string | null>(null)
  const [selected, setSelected] = useState<IntegrationInfo | null>(null)
  const [keyValue, setKeyValue] = useState('')
  const [label, setLabel] = useState('')
  const [answers, setAnswers] = useState<Record<string, any>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [oauth, setOAuth] = useState<OAuthAttempt | null>(null)
  const [oauthCode, setOAuthCode] = useState('')
  const [oauthFinished, setOAuthFinished] = useState(false)
  const [oauthMessage, setOAuthMessage] = useState('')
  const [providerClosing, setProviderClosing] = useState(false)
  const [customClosing, setCustomClosing] = useState(false)

  useEffect(() => {
    if (!providerClosing) return
    const timer = window.setTimeout(() => {
      setProviderClosing(false)
      setSelected(null)
    }, motionDuration(180))
    return () => window.clearTimeout(timer)
  }, [providerClosing])

  useEffect(() => {
    if (!customClosing) return
    const timer = window.setTimeout(() => {
      setCustomClosing(false)
      setCustomOpen(false)
    }, motionDuration(180))
    return () => window.clearTimeout(timer)
  }, [customClosing])

  const connectable = useMemo(
    () =>
      integrations
        .filter((item) =>
          item.methods.some((method) => method.type === 'key' || method.type === 'oauth' || method.type === 'external'),
        )
        .filter((item) => !item.id.startsWith('custom-')),
    [integrations],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return connectable
    return connectable.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.methods.some((method) => method.label.toLowerCase().includes(q)),
    )
  }, [connectable, query])

  const connectedProviders = connectedModelProviders(models, providers, integrations)
  const catalogUnavailable = catalogStatus === 'error'
  const customProviders = providers.filter(
    (provider) =>
      provider.id !== LOCAL_MODELS_PROVIDER_ID && (provider.custom || provider.id.startsWith('custom-')),
  )

  useEffect(() => {
    if (!selected) return
    setKeyValue('')
    setLabel('')
    setError(null)
    setOAuth(null)
    setOAuthFinished(false)
    setOAuthCode('')
    setOAuthMessage('')
    const keyMethod = selected.methods.find((method) => method.type === 'key')
    setAnswers(initialAnswers(keyMethod?.form))
  }, [selected])

  useEffect(() => {
    if (!oauth || !selected || oauthFinished) return
    let cancelled = false
    const tick = async () => {
      try {
        const result = await window.codeon.request('integrations.oauth.status', {
          integrationID: selected.id,
          attemptID: oauth.attemptID,
        })
        if (cancelled) return
        const status = result?.status
        if (status?.status === 'complete') {
          setOAuthFinished(true)
          setOAuthMessage('Signed in. Loading models…')
          const snapshot = (await window.codeon.request('bootstrap', {
            preferredProviderID: selected.id,
          })) as Bootstrap
          if (cancelled) return
          onConnected(snapshot)
          setProviderClosing(true)
        } else if (status?.status === 'failed') {
          setOAuthFinished(true)
          setError(status.message || 'Sign-in failed.')
        } else if (status?.status === 'expired') {
          setOAuthFinished(true)
          setError('Sign-in expired. Start again.')
        }
      } catch {
        // Transient poll failures are ignored; the next tick retries.
      }
    }
    const interval = window.setInterval(() => void tick(), 2000)
    void tick()
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [oauth, selected, oauthFinished, onConnected])

  const refresh = async () => {
    setRefreshing(true)
    setError(null)
    try {
      await onRefresh()
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setRefreshing(false)
    }
  }

  const submitKey = async (method: IntegrationMethod) => {
    if (!selected) return
    if (!keyValue.trim()) {
      setError('Enter an API key.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const snapshot = (await window.codeon.request('integrations.connectKey', {
        integrationID: selected.id,
        key: keyValue.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(buildAnswers(method.form, answers) ? { answer: buildAnswers(method.form, answers) } : {}),
      })) as Bootstrap
      onConnected(snapshot)
      setProviderClosing(true)
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setBusy(false)
    }
  }

  const startOAuth = async (method: IntegrationMethod) => {
    if (!selected || !method.id) return
    setBusy(true)
    setError(null)
    setOAuth(null)
    setOAuthFinished(false)
    setOAuthCode('')
    setOAuthMessage('')
    try {
      const answer = buildAnswers(method.form, answers)
      const result = await window.codeon.request('integrations.oauth.start', {
        integrationID: selected.id,
        methodID: method.id,
        ...(answer ? { answer } : {}),
      })
      const attempt = result?.attempt as OAuthAttempt
      if (!attempt?.attemptID) throw new Error('The provider did not start a sign-in attempt.')
      setOAuth(attempt)
      setOAuthMessage('Waiting for sign-in in your browser…')
      await window.codeon.openExternal(attempt.url)
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setBusy(false)
    }
  }

  const completeOAuth = async () => {
    if (!selected || !oauth) return
    if ((oauth.mode === 'code' || oauth.paste) && !oauthCode.trim()) {
      setError(oauth.mode === 'code' ? 'Enter the authorization code.' : 'Paste the redirect URL.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const snapshot = (await window.codeon.request('integrations.oauth.complete', {
        integrationID: selected.id,
        attemptID: oauth.attemptID,
        ...(oauthCode.trim() ? { code: oauthCode.trim() } : {}),
      })) as Bootstrap
      onConnected(snapshot)
      setProviderClosing(true)
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setBusy(false)
    }
  }

  const cancelOAuth = async () => {
    if (!selected || !oauth) return
    try {
      await window.codeon.request('integrations.oauth.cancel', {
        integrationID: selected.id,
        attemptID: oauth.attemptID,
      })
    } catch {
      // best effort
    }
    setOAuth(null)
    setOAuthFinished(false)
    setOAuthCode('')
    setOAuthMessage('')
    setError(null)
  }

  const closeProviderDialog = () => {
    if (providerClosing) return
    if (oauth && selected) {
      void window.codeon
        .request('integrations.oauth.cancel', {
          integrationID: selected.id,
          attemptID: oauth.attemptID,
        })
        .catch(() => undefined)
    }
    setOAuth(null)
    setOAuthFinished(false)
    setOAuthCode('')
    setOAuthMessage('')
    setError(null)
    setProviderClosing(true)
  }

  const submitExternal = async (method: IntegrationMethod) => {
    if (!selected || !method.id) return
    setBusy(true)
    setError(null)
    try {
      const answer = buildAnswers(method.form, answers)
      const snapshot = (await window.codeon.request('integrations.connectExternal', {
        integrationID: selected.id,
        methodID: method.id,
        ...(answer ? { answer } : {}),
      })) as Bootstrap
      onConnected(snapshot)
      setProviderClosing(true)
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setBusy(false)
    }
  }

  const openCustomProvider = () => {
    setCustomClosing(false)
    setCustomName('')
    setCustomUrl('')
    setCustomKey('')
    setCustomModels('')
    setCustomError(null)
    setCustomMessage(null)
    setCustomOpen(true)
  }

  const closeCustomProvider = () => {
    if (customBusy || customFetching || customClosing) return
    setCustomClosing(true)
    setCustomError(null)
    setCustomMessage(null)
  }

  const fetchCustomModels = async () => {
    if (!customUrl.trim()) {
      setCustomError('Enter the provider URL first.')
      return
    }
    setCustomFetching(true)
    setCustomError(null)
    setCustomMessage(null)
    try {
      const result = await window.codeon.request('providers.customModels', {
        baseURL: customUrl.trim(),
        apiKey: customKey.trim(),
      })
      const list = Array.isArray(result?.models) ? (result.models as string[]) : []
      setCustomModels(list.join('\n'))
      setCustomMessage(`Found ${list.length} model${list.length === 1 ? '' : 's'}.`)
    } catch (err) {
      setCustomError(sanitizeError(err))
    } finally {
      setCustomFetching(false)
    }
  }

  const saveCustomProvider = async () => {
    if (!customName.trim()) {
      setCustomError('Enter a provider name.')
      return
    }
    if (!customUrl.trim()) {
      setCustomError('Enter the provider URL.')
      return
    }
    const models = customModels
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean)
    setCustomBusy(true)
    setCustomError(null)
    setCustomMessage(null)
    try {
      const snapshot = (await window.codeon.request('providers.addCustom', {
        name: customName.trim(),
        baseURL: customUrl.trim(),
        apiKey: customKey.trim(),
        models,
      })) as Bootstrap
      onConnected(snapshot)
      setCustomClosing(true)
      setCustomMessage(null)
    } catch (err) {
      setCustomError(sanitizeError(err))
    } finally {
      setCustomBusy(false)
    }
  }

  const removeCustomProvider = async (id: string) => {
    setRemovingCustomId(id)
    setError(null)
    try {
      const snapshot = (await window.codeon.request('providers.removeCustom', { id })) as Bootstrap
      onConnected(snapshot)
    } catch (err) {
      setError(sanitizeError(err))
    } finally {
      setRemovingCustomId(null)
    }
  }

  useEffect(() => {
    if (!selected) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || busy || providerClosing) return
      event.preventDefault()
      closeProviderDialog()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // closeProviderDialog is intentionally derived from selected/oauth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, oauth, busy, providerClosing])

  const keyMethod = selected?.methods.find((method) => method.type === 'key')
  const oauthMethods = selected?.methods.filter((method) => method.type === 'oauth') ?? []
  const externalMethods = selected?.methods.filter((method) => method.type === 'external') ?? []
  const selectedProvider = selected ? providers.find((provider) => provider.id === selected.id) : undefined
  const selectedModelCount = selected
    ? (selectedProvider?.modelCount ?? models.filter((model) => model.providerID === selected.id).length)
    : 0

  const panel = (
    <div className="connect-panel connect-panel-embedded">
      {models.length > 0 || connectedProviders.length > 0 ? (
        <div className={`connect-summary ${models.length === 0 || catalogUnavailable ? 'connect-summary-warning' : ''}`}>
          <div className="connect-summary-title">
            {models.length > 0 && !catalogUnavailable ? <Check size={15} /> : <CircleAlert size={15} />}
            <span>
              {catalogUnavailable && models.length > 0
                ? `${models.length} model${models.length === 1 ? '' : 's'} available (last known)`
                : models.length > 0
                  ? `${models.length} model${models.length === 1 ? '' : 's'} available`
                  : `Provider connected. No models returned yet.`}
            </span>
          </div>
          {connectedProviders.length > 0 ? (
            <div className="connect-summary-providers">
              {connectedProviders.map((provider) => (
                <span className="provider-chip" key={provider.id}>
                  <ProviderLogo providerID={provider.id} providerName={provider.name} size={14} />
                  {provider.name}
                  {provider.modelCount === 0 ? <span className="badge badge-warn">No models</span> : null}
                </span>
              ))}
            </div>
          ) : null}
          {catalogUnavailable && models.length > 0 ? (
            <div className="connect-summary-note">The last refresh failed. Retry to update this list.</div>
          ) : models.length === 0 && connectedProviders.length > 0 ? (
            <div className="connect-summary-note">Refresh models or check the provider connection.</div>
          ) : null}
        </div>
      ) : null}

      {error && !selected ? (
        <div className="inline-error" role="alert">
          <CircleAlert size={15} />
          <span>{error}</span>
        </div>
      ) : null}

      <section className="connect-section">
        <div className="connect-section-head">
          <div>
            <h3>Local runtimes</h3>
            <p>Codeon detects models already served on this computer. No account or key is needed.</p>
          </div>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
            {refreshing ? 'Checking…' : 'Check again'}
          </button>
        </div>
        <div className="runtime-grid">
          {localRuntimes.map((runtime) => (
            <div className={`runtime-card ${runtime.detected ? 'detected' : ''}`} key={runtime.id}>
              <div className="runtime-top">
                <span className="runtime-icon">
                  <ProviderLogo providerID={runtime.id} providerName={runtime.name} size={16} />
                </span>
                <span className="runtime-name">{runtime.name}</span>
                <span className={`status-pill ${runtime.detected ? 'ok' : 'muted'}`}>
                  <span className="status-dot" />
                  {runtime.detected ? 'Detected' : 'Not detected'}
                </span>
              </div>
              <div className="runtime-endpoint">{runtime.endpoint}</div>
              <div className="runtime-foot">
                <span className="runtime-meta">
                  {runtime.detected
                    ? `${runtime.modelCount} model${runtime.modelCount === 1 ? '' : 's'} ready`
                    : 'Start the runtime, then check again.'}
                </span>
                {RUNTIME_LINKS[runtime.id] ? (
                  <button
                    className="link-btn"
                    type="button"
                    onClick={() => void window.codeon.openExternal(RUNTIME_LINKS[runtime.id]!)}
                  >
                    Setup guide
                    <ExternalLink size={12} />
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="connect-section">
        <div className="connect-section-head">
          <div>
            <h3>Custom provider</h3>
            <p>Connect any OpenAI-compatible endpoint with your own URL, API key, and model IDs.</p>
          </div>
          <button className="btn btn-secondary btn-small" type="button" onClick={openCustomProvider}>
            <Plus size={13} />
            Add custom provider
          </button>
        </div>
        {customProviders.length > 0 ? (
          <div className="custom-provider-list">
            {customProviders.map((provider) => (
              <div className="custom-provider-row" key={provider.id}>
                <span className="provider-row-icon">
                  <ProviderLogo providerID={provider.id} providerName={provider.name} size={18} />
                </span>
                <span className="provider-row-text">
                  <span className="provider-row-name">{provider.name}</span>
                  <span className="provider-row-meta">
                    Custom provider · {provider.modelCount} model{provider.modelCount === 1 ? '' : 's'}
                  </span>
                </span>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => void removeCustomProvider(provider.id)}
                  disabled={removingCustomId === provider.id}
                  aria-label={`Remove ${provider.name}`}
                  title="Remove custom provider"
                >
                  {removingCustomId === provider.id ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="custom-provider-empty">
            Works with LM Studio, Ollama, OpenRouter, Together, vLLM, and any server that speaks the OpenAI API.
          </div>
        )}
      </section>

      <section className="connect-section">
        <div className="connect-section-head">
          <div>
            <h3>Connect a provider</h3>
            <p>All supported providers. Use your own API key or sign in. Keys stay in Codeon&apos;s local engine data folder.</p>
          </div>
        </div>
        <div className="provider-search">
          <Search size={15} />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search providers"
            aria-label="Search providers"
          />
          {query ? (
            <button className="popover-search-clear" type="button" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={13} />
            </button>
          ) : null}
        </div>
        <div className="provider-list">
          {filtered.length === 0 ? (
            <div className="provider-empty">No providers match “{query}”.</div>
          ) : (
            filtered.map((integration) => (
              <button
                className="provider-row"
                type="button"
                key={integration.id}
                onClick={() => setSelected(integration)}
              >
                <span className="provider-row-icon">
                  <ProviderLogo providerID={integration.id} providerName={integration.name} size={18} />
                </span>
                <span className="provider-row-text">
                  <span className="provider-row-name">{integration.name}</span>
                  <span className="provider-row-meta">
                    {integration.methods
                      .filter((method) => method.type === 'key' || method.type === 'oauth' || method.type === 'external')
                      .map((method) => method.label)
                      .join(' · ')}
                  </span>
                </span>
                {integration.connected && integration.status === 'needs_auth' ? (
                  <span className="badge badge-warn">Needs sign-in</span>
                ) : integration.connected ? (
                  <span className="badge badge-connected">
                    <Check size={11} />
                    Connected
                  </span>
                ) : (
                  <ChevronRight size={15} className="provider-row-chevron" />
                )}
              </button>
            ))
          )}
        </div>
      </section>

      <div className="connect-note">
        Codeon does not include built-in model access. Connect a provider with your own account or API key, or use a local model.
      </div>

      {selected ? (
        <div
          className={`modal-backdrop ${providerClosing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy && !providerClosing) closeProviderDialog()
          }}
        >
          <div className="modal connect-modal" role="dialog" aria-modal="true" aria-labelledby="connect-modal-title">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">Connect provider</div>
                <h2 id="connect-modal-title" className="connect-modal-title">
                  <ProviderLogo providerID={selected.id} providerName={selected.name} size={20} />
                  <span>{selected.name}</span>
                </h2>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => closeProviderDialog()}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>

            <div className="modal-body">
              {selected.connected && selected.status === 'needs_auth' && selected.statusMessage ? (
                <div className="inline-error" role="alert">
                  <CircleAlert size={15} />
                  <span>{selected.statusMessage}</span>
                </div>
              ) : null}
              {selected.connected ? (
                <div className="connected-banner">
                  <Check size={15} />
                  <span>
                    {selected.status === 'needs_auth'
                      ? `${selected.name} needs you to sign in again. Reconnect it below.`
                      : selectedModelCount > 0
                        ? `${selected.name} is connected. Its models are available in the model picker.`
                        : `${selected.name} is connected. No models are loaded yet. Use Refresh models or check the connection.`}
                  </span>
                </div>
              ) : null}

              {error ? (
                <div className="inline-error" role="alert">
                  <CircleAlert size={15} />
                  <span>{error}</span>
                </div>
              ) : null}

              {keyMethod ? (
                <div className="connect-method">
                  <h3>{keyMethod.label || 'API key'}</h3>
                  <label className="field-block">
                    <span className="field-label">API key</span>
                    <input
                      className="text-input"
                      type="password"
                      value={keyValue}
                      onChange={(event) => setKeyValue(event.target.value)}
                      placeholder="Paste your API key"
                      autoComplete="off"
                      autoFocus
                    />
                  </label>
                  <label className="field-block">
                    <span className="field-label">Label (optional)</span>
                    <input
                      className="text-input"
                      type="text"
                      value={label}
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder="Work account"
                    />
                  </label>
                  <FormFields
                    fields={keyMethod.form}
                    answers={answers}
                    onChange={(key, value) => setAnswers((previous) => ({ ...previous, [key]: value }))}
                  />
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => void submitKey(keyMethod)}
                    disabled={busy || !keyValue.trim()}
                  >
                    {busy ? <Loader2 size={15} className="spin" /> : <KeyRound size={15} />}
                    {busy ? 'Connecting…' : 'Connect'}
                  </button>
                </div>
              ) : null}

              {oauthMethods.length > 0 ? (
                <div className="connect-method">
                  <h3>Sign in</h3>
                  {!oauth ? (
                    <div className="oauth-methods">
                      {oauthMethods.map((method) => (
                        <button
                          className="btn btn-secondary"
                          type="button"
                          key={method.id ?? method.label}
                          onClick={() => void startOAuth(method)}
                          disabled={busy}
                        >
                          <ExternalLink size={14} />
                          {method.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="oauth-flow">
                      <div className="oauth-instructions">{oauth.instructions}</div>
                      {oauth.notice ? <div className="oauth-notice">{oauth.notice}</div> : null}
                      <div className="oauth-waiting">
                        <Loader2 size={14} className={oauthFinished ? '' : 'spin'} />
                        <span>{oauthMessage || 'Waiting for sign-in…'}</span>
                      </div>
                      <div className="oauth-actions">
                        <button
                          className="btn btn-secondary btn-small"
                          type="button"
                          onClick={() => void window.codeon.openExternal(oauth.url)}
                        >
                          <ExternalLink size={13} />
                          Open sign-in page again
                        </button>
                        <button className="btn btn-ghost btn-small" type="button" onClick={() => void cancelOAuth()}>
                          Cancel
                        </button>
                      </div>
                      {oauth.mode === 'code' || oauth.paste ? (
                        <div className="oauth-code">
                          <label className="field-block">
                            <span className="field-label">
                              {oauth.mode === 'code' ? 'Authorization code' : 'Redirect URL'}
                            </span>
                            <input
                              className="text-input"
                              type="text"
                              value={oauthCode}
                              onChange={(event) => setOAuthCode(event.target.value)}
                              placeholder={
                                oauth.mode === 'code' ? 'Paste the code from the browser' : 'Paste the full redirect URL'
                              }
                              autoComplete="off"
                            />
                          </label>
                          <button
                            className="btn btn-primary btn-small"
                            type="button"
                            onClick={() => void completeOAuth()}
                            disabled={busy || !oauthCode.trim()}
                          >
                            {busy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
                            Complete sign-in
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}

              {externalMethods.length > 0 ? (
                <div className="connect-method">
                  <h3>Use a local agent</h3>
                  <p className="connect-method-note">
                    Uses the account already signed in on this computer. Codeon runs the local agent command to connect.
                  </p>
                  {externalMethods.map((method) => (
                    <div key={method.id ?? method.label}>
                      <FormFields
                        fields={method.form}
                        answers={answers}
                        onChange={(key, value) => setAnswers((previous) => ({ ...previous, [key]: value }))}
                      />
                      <div className="oauth-methods">
                        <button
                          className="btn btn-secondary"
                          type="button"
                          onClick={() => {
                            if (method.type === 'external') void submitExternal(method)
                          }}
                          disabled={busy}
                        >
                          {busy ? <Loader2 size={14} className="spin" /> : <ExternalLink size={14} />}
                          {busy ? 'Connecting…' : method.label}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {!keyMethod && oauthMethods.length === 0 && externalMethods.length === 0 ? (
                <div className="provider-empty">This provider has no connect method available.</div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {customOpen ? (
        <div
          className={`modal-backdrop ${customClosing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !customBusy && !customClosing) closeCustomProvider()
          }}
        >
          <div className="modal connect-modal custom-provider-modal" role="dialog" aria-modal="true" aria-labelledby="custom-provider-title">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">Custom provider</div>
                <h2 id="custom-provider-title">Add an OpenAI-compatible provider</h2>
              </div>
              <button className="icon-btn" type="button" onClick={closeCustomProvider} aria-label="Close">
                <X size={17} />
              </button>
            </div>
            <div className="modal-body">
              {customError ? (
                <div className="inline-error" role="alert">
                  <CircleAlert size={15} />
                  <span>{customError}</span>
                </div>
              ) : null}
              {customMessage ? (
                <div className="connected-banner">
                  <Check size={15} />
                  <span>{customMessage}</span>
                </div>
              ) : null}
              <label className="field-block">
                <span className="field-label">Provider name</span>
                <input
                  className="text-input"
                  type="text"
                  value={customName}
                  onChange={(event) => setCustomName(event.target.value)}
                  placeholder="My provider"
                  autoFocus
                />
              </label>
              <label className="field-block">
                <span className="field-label">Base URL</span>
                <input
                  className="text-input"
                  type="text"
                  value={customUrl}
                  onChange={(event) => setCustomUrl(event.target.value)}
                  placeholder="https://api.example.com/v1"
                  autoComplete="off"
                  spellCheck={false}
                />
                <span className="field-hint">Example: http://localhost:1234/v1 or https://openrouter.ai/api/v1</span>
              </label>
              <label className="field-block">
                <span className="field-label">API key (optional)</span>
                <input
                  className="text-input"
                  type="password"
                  value={customKey}
                  onChange={(event) => setCustomKey(event.target.value)}
                  placeholder="sk-…"
                  autoComplete="off"
                />
              </label>
              <div className="field-block">
                <div className="custom-models-head">
                  <span className="field-label">Models</span>
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    onClick={() => void fetchCustomModels()}
                    disabled={customFetching || customBusy || !customUrl.trim()}
                  >
                    {customFetching ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                    {customFetching ? 'Loading…' : 'Load models'}
                  </button>
                </div>
                <textarea
                  className="text-input custom-models-input"
                  rows={4}
                  value={customModels}
                  onChange={(event) => setCustomModels(event.target.value)}
                  placeholder={'One model ID per line, for example:\ngpt-4o-mini\nmeta-llama/llama-3.1-8b-instruct'}
                  spellCheck={false}
                />
                <span className="field-hint">
                  Leave empty to let Codeon discover models from the server&apos;s /models endpoint.
                </span>
              </div>
              <div className="custom-provider-actions">
                <button className="btn btn-ghost" type="button" onClick={closeCustomProvider} disabled={customBusy}>
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => void saveCustomProvider()}
                  disabled={customBusy || !customName.trim() || !customUrl.trim()}
                >
                  {customBusy ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
                  {customBusy ? 'Saving…' : 'Add provider'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )

  return panel
}
