import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CircleAlert,
  Cpu,
  FileText,
  FolderOpen,
  HardDrive,
  Keyboard,
  ListTree,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'

import { buildSlashCommands } from '../commands'
import { deriveModelControl } from '../model-state'
import type {
  AppearanceSettings,
  ApprovalMode,
  Bootstrap,
  ModelInfo,
  ModelRef,
  RuntimeReceipt,
  SettingsTab,
} from '../types'
import {
  approvalDescription,
  approvalLabel,
  formatContext,
  providerDisplayName,
  sanitizeLabel,
  shortcutModifier,
  variantLabel,
  smallLocalModelWarning,
} from '../utils'
import { AgentInstructionsPanel } from './AgentInstructionsPanel'
import { AppearancePanel } from './AppearancePanel'
import { ConnectModelPanel } from './ConnectModelPanel'
import { LocalModelsPanel } from './LocalModelsPanel'
import { ProviderLogo } from './ProviderLogo'
import { SkillsPanel } from './SkillsPanel'

type SettingsViewProps = {
  boot: Bootstrap
  approvalMode: ApprovalMode
  selectedModel: ModelRef | null
  selectedModelInfo: ModelInfo | null
  appearance: AppearanceSettings
  activeSessionId?: string | null
  tab: SettingsTab
  closing?: boolean
  onTabChange: (tab: SettingsTab) => void
  onClose: () => void
  onApprovalModeChange: (mode: ApprovalMode) => void
  onAppearanceChange: (patch: Partial<AppearanceSettings>) => void
  onRefresh: () => Promise<void>
  onConnected: (snapshot: Bootstrap) => void
  onError: (message: string) => void
}

type AppInfo = {
  version: string
  platform: string
  packaged: boolean
  dataDir: string
  engineDataDir: string
  configDir: string
  logDir: string
  engineLog?: string
}

const APPROVAL_OPTIONS: Array<{
  mode: ApprovalMode
  icon: typeof ShieldCheck
  label: string
  description: string
}> = [
  { mode: 'ask', icon: ShieldCheck, label: approvalLabel('ask'), description: approvalDescription('ask') },
  { mode: 'auto', icon: Zap, label: approvalLabel('auto'), description: approvalDescription('auto') },
  { mode: 'plan', icon: ListTree, label: approvalLabel('plan'), description: approvalDescription('plan') },
]

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Server }> = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'local-models', label: 'Local Models', icon: HardDrive },
  { id: 'models', label: 'Models', icon: Cpu },
  { id: 'skills', label: 'Skills', icon: Sparkles },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'engine', label: 'Engine', icon: Server },
  { id: 'shortcuts', label: 'Keyboard', icon: Keyboard },
]

export function SettingsView({
  boot,
  approvalMode,
  selectedModel,
  selectedModelInfo,
  appearance,
  activeSessionId,
  tab,
  closing = false,
  onTabChange,
  onClose,
  onApprovalModeChange,
  onAppearanceChange,
  onRefresh,
  onConnected,
  onError,
}: SettingsViewProps) {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [diagnostics, setDiagnostics] = useState<{
    selectedModel: ModelRef | null
    globalReceipt: RuntimeReceipt | null
    sessions: Record<string, { model: ModelRef; receipt: RuntimeReceipt }>
    local: Record<string, any> | null
    logPath: string
  } | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const mod = shortcutModifier()

  useEffect(() => {
    let cancelled = false
    void window.codeon
      .appInfo()
      .then((result: AppInfo) => {
        if (!cancelled) setInfo(result)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const loadDiagnostics = () => {
    void window.codeon
      .request('diagnostics.model')
      .then((result) => setDiagnostics(result))
      .catch(() => undefined)
  }

  useEffect(() => {
    if (tab !== 'engine') return
    loadDiagnostics()
  }, [tab])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const active = dialogRef.current?.querySelector<HTMLElement>('.settings-tab.active')
      ;(active ?? dialogRef.current)?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (closing) return
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return
        // A provider connect dialog or local confirm dialog is open on top of Settings; keep Settings in place.
        if (document.querySelector('.connect-modal, .lm-confirm-overlay')) return
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const root = dialogRef.current
      if (!root) return
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null)
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (!root.contains(document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closing, onClose])

  const openPath = async (target: string | undefined) => {
    if (!target) return
    const error = await window.codeon.openPath(target)
    if (error) onError(error)
  }

  const refresh = async () => {
    setRefreshing(true)
    try {
      await onRefresh()
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setRefreshing(false)
    }
  }

  const dataDir = info?.dataDir ?? boot.engine.dataDir
  const configDir = info?.configDir ?? boot.engine.configDir
  const engineLog = info?.engineLog
  const slashCommands = buildSlashCommands(boot.commands)
  const catalogStatus = boot.catalogStatus ?? 'ready'
  const catalogError = boot.catalogError ?? null
  const modelControl = deriveModelControl(boot, selectedModel)
  const currentModelName = selectedModelInfo?.name ?? (selectedModel ? sanitizeLabel(selectedModel.id) : null)
  const currentModelUnavailable = Boolean(selectedModel && !selectedModelInfo)
  const currentModelMeta = selectedModelInfo
    ? [
        selectedModelInfo.providerName,
        formatContext(selectedModelInfo.context),
        selectedModel?.variant ? `Reasoning: ${variantLabel(selectedModel.variant)}` : null,
        selectedModelInfo.limitPolicy === 'unlimited-by-codeon'
          ? 'Unlimited'
          : selectedModelInfo.limitPolicy === 'provider-managed'
            ? 'Provider limits apply'
            : 'Limits set by provider',
      ]
        .filter(Boolean)
        .join(' · ')
    : selectedModel
      ? [
          providerDisplayName(selectedModel.providerID, selectedModel.providerID),
          catalogStatus === 'error'
            ? 'Model list unavailable. Retry to check this model.'
            : 'This model is not available. Choose another model.',
        ]
          .filter(Boolean)
          .join(' · ')
      : catalogStatus === 'error'
        ? 'Could not load models. Retry or check your provider connection.'
        : boot.models.length > 0
          ? 'Choose a model from the composer.'
          : modelControl.connectedProviders.length > 0
            ? 'Provider connected. No models are loaded yet. Refresh models or check the connection.'
            : 'No models are connected yet. Choose a provider or local model below.'
  const currentStatusClass = selectedModelInfo ? 'ok' : currentModelUnavailable ? 'unavailable' : ''
  const currentStatusLabel = selectedModelInfo ? 'Active' : currentModelUnavailable ? 'Unavailable' : 'None'

  return (
    <div
      className={`settings-overlay settings-overlay-wide ${closing ? 'is-closing' : ''}`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closing) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="settings-modal settings-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
      >
        <div className="settings-modal-head">
          <h1 id="settings-title">Settings</h1>
          <button className="icon-btn settings-close" type="button" onClick={onClose} aria-label="Close settings">
            <X size={18} />
          </button>
        </div>

        <div className="settings-modal-body">
          <nav className="settings-tabs" aria-label="Settings sections">
            {TABS.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  className={`settings-tab ${tab === item.id ? 'active' : ''}`}
                  type="button"
                  aria-current={tab === item.id ? 'page' : undefined}
                  onClick={() => onTabChange(item.id)}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>

          <div key={tab} className={`settings-pane ${tab === 'local-models' ? 'settings-pane-fill' : ''}`}>
            {tab === 'general' ? (
              <>
                <div className="settings-pane-head">
                  <h2>General</h2>
                  <p>Defaults for new chats and how you work with Codeon.</p>
                </div>

                <AgentInstructionsPanel
                  directory={boot.location}
                  onError={onError}
                />

                <section className="settings-card">
                  <div className="settings-card-head">
                    <h3>Approval mode</h3>
                    <p>This applies to new chats. You can change it per chat from the composer or with /plan.</p>
                  </div>
                  <div className="settings-options">
                    {APPROVAL_OPTIONS.map((option) => {
                      const Icon = option.icon
                      const active = approvalMode === option.mode
                      return (
                        <button
                          key={option.mode}
                          className={`settings-option ${active ? 'active' : ''}`}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => onApprovalModeChange(option.mode)}
                        >
                          <span className="settings-option-icon">
                            <Icon size={16} />
                          </span>
                          <span className="settings-option-text">
                            <span className="settings-option-label">{option.label}</span>
                            <span className="settings-option-desc">{option.description}</span>
                          </span>
                          {active ? <Check size={16} className="settings-option-check" /> : null}
                        </button>
                      )
                    })}
                  </div>
                </section>

                <section className="settings-card">
                  <div className="settings-card-head">
                    <h3>Slash commands</h3>
                    <p>Type / in the message box to see these commands while you type.</p>
                  </div>
                  <div className="slash-command-list">
                    {slashCommands.map((command) => (
                      <div className="slash-command-row" key={command.name}>
                        <code>/{command.name}</code>
                        <span>{command.description}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            ) : null}

            {tab === 'local-models' ? (
              <LocalModelsPanel
                selectedModel={selectedModel}
                activeSessionId={activeSessionId}
                onConnected={onConnected}
              />
            ) : null}

            {tab === 'skills' ? <SkillsPanel directory={boot.location} onError={onError} /> : null}

            {tab === 'models' ? (
              <>
                <div className="settings-pane-head settings-pane-head-row">
                  <div>
                    <h2>Models &amp; providers</h2>
                    <p>Connect a local runtime or your own provider account. Everything stays on this computer.</p>
                  </div>
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    onClick={() => void refresh()}
                    disabled={refreshing}
                  >
                    <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
                    {refreshing ? 'Refreshing…' : 'Refresh models'}
                  </button>
                </div>

                {catalogStatus === 'error' ? (
                  <div className="inline-error settings-model-error" role="alert">
                    <CircleAlert size={15} />
                    <span>Could not load models{catalogError ? `: ${catalogError}` : '.'}</span>
                  </div>
                ) : null}

                <section className="settings-card settings-current-model">
                  <div className="settings-current-model-main">
                    {selectedModelInfo || selectedModel ? (
                      <ProviderLogo
                        providerID={selectedModelInfo?.providerID ?? selectedModel!.providerID}
                        providerName={selectedModelInfo?.providerName ?? selectedModel!.providerID}
                        size={22}
                      />
                    ) : null}
                    <div>
                      <div className="settings-model-name">{currentModelName ?? 'No model selected'}</div>
                      <div className="settings-model-meta">{currentModelMeta}</div>
                      {smallLocalModelWarning(selectedModelInfo) ? (
                        <div className="settings-model-meta">{smallLocalModelWarning(selectedModelInfo)}</div>
                      ) : null}
                    </div>
                  </div>
                  <span className={`settings-model-status ${currentStatusClass}`}>
                    <span className="status-dot" />
                    {currentStatusLabel}
                  </span>
                </section>

                <ConnectModelPanel
                  models={boot.models}
                  providers={boot.providers}
                  integrations={boot.integrations}
                  localRuntimes={boot.localRuntimes}
                  catalogStatus={catalogStatus}
                  onRefresh={onRefresh}
                  onConnected={onConnected}
                />
              </>
            ) : null}

            {tab === 'appearance' ? (
              <AppearancePanel appearance={appearance} onChange={onAppearanceChange} onError={onError} />
            ) : null}

            {tab === 'engine' ? (
              <>
                <div className="settings-pane-head">
                  <h2>Engine</h2>
                  <p>Codeon stores its engine database, configuration, and logs in its own folder.</p>
                </div>
                <section className="settings-card">
                  <div className="settings-kv">
                    <div className="settings-kv-row">
                      <span className="settings-kv-label">Status</span>
                      <span className="settings-kv-value">
                        <span className={`status-dot ${boot.engine.connected ? 'online' : ''}`} />
                        {boot.engine.connected ? 'Connected' : 'Starting or offline'}
                      </span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-label">Version</span>
                      <span className="settings-kv-value">{info?.version ?? boot.engine.version}</span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-label">Data folder</span>
                      <span className="settings-kv-value mono">{dataDir}</span>
                    </div>
                    <div className="settings-kv-row">
                      <span className="settings-kv-label">Config folder</span>
                      <span className="settings-kv-value mono">{configDir}</span>
                    </div>
                  </div>
                  <div className="settings-actions">
                    <button className="btn btn-secondary btn-small" type="button" onClick={() => void openPath(dataDir)}>
                      <FolderOpen size={13} />
                      Open data folder
                    </button>
                    <button className="btn btn-secondary btn-small" type="button" onClick={() => void openPath(configDir)}>
                      <FolderOpen size={13} />
                      Open config folder
                    </button>
                    {engineLog ? (
                      <button className="btn btn-secondary btn-small" type="button" onClick={() => void openPath(engineLog)}>
                        <FileText size={13} />
                        Open engine log
                      </button>
                    ) : null}
                  </div>
                </section>
                <section className="settings-card">
                  <div className="settings-card-head settings-card-head-row">
                    <div>
                      <h3>Model routing</h3>
                      <p>The last confirmed model and runtime receipt for this chat and the app.</p>
                    </div>
                    <button className="btn btn-secondary btn-small" type="button" onClick={loadDiagnostics}>
                      <RefreshCw size={13} /> Refresh
                    </button>
                  </div>
                  {(() => {
                    const sessionEntry = activeSessionId ? diagnostics?.sessions?.[activeSessionId] : undefined
                    const receipt = sessionEntry?.receipt ?? diagnostics?.globalReceipt ?? null
                    const model = sessionEntry?.model ?? receipt?.resolved ?? diagnostics?.selectedModel ?? null
                    if (!diagnostics) return <div className="agent-instructions-loading">Loading diagnostics…</div>
                    return (
                      <div className="settings-kv">
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Confirmed model</span>
                          <span className="settings-kv-value">
                            {model ? `${model.providerID}/${model.id}${model.variant ? `@${model.variant}` : ''}` : 'None'}
                          </span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Verification</span>
                          <span className="settings-kv-value">
                            {receipt ? `${receipt.verification} · ${receipt.runtime.kind}` : 'Not confirmed yet'}
                          </span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Runtime instance</span>
                          <span className="settings-kv-value mono">{receipt?.runtime.instanceId ?? '—'}</span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Loaded model file</span>
                          <span className="settings-kv-value mono">{receipt?.runtime.modelPath ?? '—'}</span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Model build</span>
                          <span className="settings-kv-value mono">{receipt?.runtime.modelBuild ?? '—'}</span>
                        </div>
                        <div className="settings-kv-row">
                          <span className="settings-kv-label">Routing log</span>
                          <span className="settings-kv-value mono">{diagnostics.logPath}</span>
                        </div>
                      </div>
                    )
                  })()}
                  <div className="settings-actions">
                    <button
                      className="btn btn-secondary btn-small"
                      type="button"
                      onClick={() => void openPath(diagnostics?.logPath)}
                      disabled={!diagnostics?.logPath}
                    >
                      <FileText size={13} />
                      Open routing log
                    </button>
                  </div>
                </section>
              </>
            ) : null}

            {tab === 'shortcuts' ? (
              <>
                <div className="settings-pane-head">
                  <h2>Keyboard</h2>
                  <p>Shortcuts for moving around Codeon.</p>
                </div>
                <section className="settings-card">
                  <div className="shortcut-list">
                    {[
                      [`${mod}+N`, 'New chat'],
                      [`${mod}+O`, 'Open project'],
                      [`${mod}+,`, 'Settings'],
                      [`${mod}+Shift+G`, 'Code Review'],
                      [`${mod}+B`, 'Toggle sidebar'],
                      [`${mod}+K`, 'Focus message box'],
                      ['/', 'Open slash commands'],
                      ['/plan', 'Enter plan mode'],
                      ['Esc', 'Close menus and dialogs'],
                    ].map(([keys, label]) => (
                      <div className="shortcut-row" key={label}>
                        <span className="shortcut-label">{label}</span>
                        <kbd className="shortcut-keys">{keys}</kbd>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            ) : null}

          </div>
        </div>
      </div>
    </div>
  )
}
