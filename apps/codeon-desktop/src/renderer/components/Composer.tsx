import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  Eraser,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Hammer,
  Image as ImageIcon,
  ListTree,
  Loader2,
  MessageSquarePlus,
  Minimize2,
  Monitor,
  Music,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Wrench,
  X,
  Zap,
} from 'lucide-react'

import type { SlashCommandInfo } from '../commands'
import type { ModelControlState } from '../model-state'
import { useCrossfade, useDelayedTrue, usePresence, useRetained } from './Presence'
import { ProviderLogo } from './ProviderLogo'
import type {
  ApprovalMode,
  AttachedFile,
  ModelInfo,
  ModelRef,
  Popover,
  ProjectInfo,
} from '../types'
import {
  approvalDescription,
  approvalLabel,
  attachmentKind,
  filterModels,
  groupModels,
  modelRefEquals,
  providerDisplayName,
  samePath,
  variantLabel, smallLocalModelWarning} from '../utils'

type ComposerProps = {
  draft: string
  onDraftChange: (value: string) => void
  attachedFiles: AttachedFile[]
  onAttach: () => void
  onRemoveFile: (path: string) => void
  dragActive?: boolean
  onSend: () => void
  onStop: () => void
  running: boolean
  selectedModel: ModelRef | null
  selectedModelInfo: ModelInfo | null
  modelState: ModelControlState
  switchingTo?: ModelInfo | null
  switchingVariant?: string | null
  models: ModelInfo[]
  onSelectModel: (model: ModelInfo) => void
  onSelectVariant: (variant: string) => void
  approvalMode: ApprovalMode
  onSelectApprovalMode: (mode: ApprovalMode) => void
  project: ProjectInfo | null
  projects: ProjectInfo[]
  onOpenProject: (path: string) => void
  onChooseProject: () => void
  onNewProject: () => void
  onUseComputer: () => void
  openPopover: Popover
  onOpenPopover: (popover: Popover) => void
  onOpenModelSettings: () => void
  onRetryModels: () => void
  commands: SlashCommandInfo[]
  onRunSlash: (name: string) => void
  textareaRef: RefObject<HTMLTextAreaElement | null>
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


function commandIcon(name: string) {
  if (name === 'plan') return ListTree
  if (name === 'build') return Hammer
  if (name === 'ask') return ShieldCheck
  if (name === 'auto') return Zap
  if (name === 'model') return SlidersHorizontal
  if (name === 'compact') return Minimize2
  if (name === 'new') return MessageSquarePlus
  if (name === 'clear') return Eraser
  if (name === 'settings' || name === 'models' || name === 'providers') return Settings
  if (name === 'help') return CircleHelp
  return Wrench
}

type ModelChip = {
  info: ModelInfo
  variant: string | null
}

function modelChipKey(chip: ModelChip | null): string {
  if (!chip) return 'none'
  return `${chip.info.providerID}/${chip.info.id}/${chip.variant ?? ''}`
}

export function Composer({
  draft,
  onDraftChange,
  attachedFiles,
  onAttach,
  onRemoveFile,
  dragActive = false,
  onSend,
  onStop,
  running,
  selectedModel,
  selectedModelInfo,
  modelState,
  switchingTo,
  switchingVariant,
  models,
  onSelectModel,
  onSelectVariant,
  approvalMode,
  onSelectApprovalMode,
  project,
  projects,
  onOpenProject,
  onChooseProject,
  onNewProject,
  onUseComputer,
  openPopover,
  onOpenPopover,
  onOpenModelSettings,
  onRetryModels,
  commands,
  onRunSlash,
  textareaRef,
}: ComposerProps) {
  const [modelQuery, setModelQuery] = useState('')
  const [activeProviderID, setActiveProviderID] = useState<string | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const modelSearchRef = useRef<HTMLInputElement | null>(null)
  const providerRailRef = useRef<HTMLDivElement | null>(null)
  const mirrorInnerRef = useRef<HTMLDivElement | null>(null)
  const hasModels = models.length > 0
  const slashDraft = draft.trim().startsWith('/')
  const hasSendableInput = draft.trim().length > 0 || attachedFiles.length > 0
  const canSend = !running && hasSendableInput && (hasModels || slashDraft)
  const slashQuery = draft.startsWith('/') && !/\s/.test(draft) ? draft.slice(1).toLowerCase() : null
  const slashOpen = slashQuery !== null && !slashDismissed && commands.length > 0

  const lastPopoverRef = useRef<Popover>(null)
  if (openPopover) lastPopoverRef.current = openPopover
  const shownPopover = openPopover ?? lastPopoverRef.current
  const lastSlashRef = useRef<{ query: string; commands: SlashCommandInfo[] }>({ query: '', commands: [] })
  const popoverPresence = usePresence(openPopover !== null, 160)
  const slashPresence = usePresence(slashOpen, 150)
  const planBarPresence = usePresence(approvalMode === 'plan', 180)
  const switchingVisible = useDelayedTrue(Boolean(switchingTo), 140)
  const switchNoteOpen = switchingVisible && Boolean(switchingTo)
  const switchNotePresence = usePresence(switchNoteOpen, 160)
  const shownSwitchingTo = useRetained(switchingTo)

  const commandToken = useMemo(() => {
    const match = /^\/([A-Za-z0-9:_-]+)(?=\s)/.exec(draft)
    if (!match) return null
    const name = (match[1] ?? '').toLowerCase()
    if (!commands.some((command) => command.name.toLowerCase() === name)) return null
    return { raw: match[0], rest: draft.slice(match[0].length) }
  }, [commands, draft])

  const filteredCommands = useMemo(() => {
    if (slashQuery === null) return commands
    if (!slashQuery) return commands
    const prefix: SlashCommandInfo[] = []
    const contains: SlashCommandInfo[] = []
    for (const command of commands) {
      const name = command.name.toLowerCase()
      if (name.startsWith(slashQuery)) prefix.push(command)
      else if (name.includes(slashQuery) || command.description.toLowerCase().includes(slashQuery)) contains.push(command)
    }
    return [...prefix, ...contains]
  }, [commands, slashQuery])

  if (slashOpen) lastSlashRef.current = { query: slashQuery ?? '', commands: filteredCommands }
  const shownSlashCommands = slashOpen ? filteredCommands : lastSlashRef.current.commands
  const shownSlashQuery = slashOpen ? (slashQuery ?? '') : lastSlashRef.current.query

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`
    if (mirrorInnerRef.current) {
      mirrorInnerRef.current.style.transform = `translateY(-${textarea.scrollTop}px)`
    }
  }, [draft, textareaRef])

  useEffect(() => {
    setSlashIndex(0)
    setSlashDismissed(false)
  }, [draft])

  useEffect(() => {
    if (slashIndex >= filteredCommands.length) setSlashIndex(0)
  }, [filteredCommands.length, slashIndex])

  useEffect(() => {
    if (openPopover === 'model' && models.length === 0) onOpenPopover(null)
  }, [models.length, onOpenPopover, openPopover])

  useEffect(() => {
    if (openPopover !== 'model') return
    setModelQuery('')
    setActiveProviderID(selectedModel?.providerID ?? null)
    const timer = window.setTimeout(() => modelSearchRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
    // Reset only when the picker opens; switching a model while it is open keeps the selected provider.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPopover])

  const runSlash = (name: string) => {
    setSlashDismissed(true)
    onOpenPopover(null)
    onRunSlash(name)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setSlashIndex((index) => (filteredCommands.length ? (index + 1) % filteredCommands.length : 0))
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setSlashIndex((index) =>
          filteredCommands.length ? (index - 1 + filteredCommands.length) % filteredCommands.length : 0,
        )
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setSlashDismissed(true)
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        const command = filteredCommands[slashIndex]
        if (command) {
          onDraftChange(`/${command.name} `)
          setSlashDismissed(true)
          textareaRef.current?.focus()
        }
        return
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        if (event.nativeEvent.isComposing) return
        const command = filteredCommands[slashIndex]
        if (command) {
          event.preventDefault()
          runSlash(command.name)
          return
        }
        // No matching command: let the draft go to the app so it can report an unknown command.
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing) return
      event.preventDefault()
      if (canSend) onSend()
    } else if (event.key === 'Escape') {
      onOpenPopover(null)
    }
  }

  const fallbackModelInfo = useMemo<ModelInfo | null>(
    () =>
      selectedModel
        ? {
            providerID: selectedModel.providerID,
            id: selectedModel.id,
            name: selectedModel.id,
            providerName: providerDisplayName(selectedModel.providerID, selectedModel.providerID),
            variants: [],
            defaultVariant: null,
            context: null,
            output: null,
            reasoning: false,
            isLocal: selectedModel.providerID === 'custom-codeon-local',
            quantization: null,
            lowQuality: false,
            status: 'active',
          }
        : null,
    [selectedModel],
  )
  const selectedChipInfo = selectedModelInfo ?? fallbackModelInfo
  const selectionUnavailable = modelState.phase === 'unavailable' || Boolean(selectedModel && !selectedModelInfo)
  const catalogUnavailable = modelState.catalogStatus === 'error'
  const variants = selectedModelInfo?.variants ?? []
  const activeVariant = selectedModel?.variant ?? selectedModelInfo?.defaultVariant ?? variants[0] ?? null
  const switchingModel = Boolean(
    switchingTo &&
      (!selectedModel ||
        switchingTo.providerID !== selectedModel.providerID ||
        switchingTo.id !== selectedModel.id),
  )
  const pendingVariant =
    switchingVariant && switchingVariant !== (selectedModel?.variant ?? activeVariant ?? '')
      ? switchingVariant
      : null
  const currentChip = useMemo<ModelChip | null>(
    () => (selectedChipInfo ? { info: selectedChipInfo, variant: activeVariant } : null),
    [activeVariant, selectedChipInfo],
  )
  const { current: shownChip, previous: outgoingChip } = useCrossfade<ModelChip | null>(
    currentChip,
    modelChipKey,
    180,
  )
  const filteredModels = filterModels(models, modelQuery)
  const providerGroups = groupModels(filteredModels)
  const providerRailKey = providerGroups.map((group) => group.providerID).join('|')
  const effectiveProviderID = providerGroups.some((group) => group.providerID === activeProviderID)
    ? activeProviderID
    : (providerGroups[0]?.providerID ?? null)
  const visibleModels = providerGroups.find((group) => group.providerID === effectiveProviderID)?.models ?? []
  useEffect(() => {
    if (openPopover !== 'model') return
    const rail = providerRailRef.current
    if (!rail) return
    const active = rail.querySelector<HTMLElement>('.provider-rail-btn.active')
    if (!active) return
    const railRect = rail.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    if (activeRect.top < railRect.top) rail.scrollTop += activeRect.top - railRect.top
    else if (activeRect.bottom > railRect.bottom) rail.scrollTop += activeRect.bottom - railRect.bottom
  }, [effectiveProviderID, openPopover, providerRailKey])
  const ApprovalIcon = approvalMode === 'auto' ? Zap : approvalMode === 'plan' ? ListTree : ShieldCheck
  const openModelSettings = () => {
    onOpenPopover(null)
    onOpenModelSettings()
  }

  const toggle = (popover: Exclude<Popover, null>) => {
    onOpenPopover(openPopover === popover ? null : popover)
  }

  return (
    <div className="composer-wrap">
      <div className="composer-shell">
        {popoverPresence.mounted ? (
          <div
            className={`popover-backdrop ${popoverPresence.closing ? 'is-closing' : ''}`}
            onClick={() => {
              if (!popoverPresence.closing) onOpenPopover(null)
            }}
            aria-hidden="true"
          />
        ) : null}

        {slashPresence.mounted ? (
          <div
            className={`composer-popover command-popover ${slashPresence.closing ? 'is-closing' : ''}`}
            role="listbox"
            aria-label="Commands"
          >
            <div className="command-popover-head">
              <span>Commands</span>
              <span className="command-popover-hint">↑↓ navigate · Tab complete · Enter run</span>
            </div>
            <div className="popover-scroll command-list">
              {shownSlashCommands.length === 0 ? (
                <div className="popover-empty">No commands match “{shownSlashQuery}”.</div>
              ) : (
                shownSlashCommands.map((command, index) => {
                  const Icon = commandIcon(command.name)
                  const active = index === slashIndex
                  return (
                    <button
                      key={command.name}
                      className={`command-option ${active ? 'selected' : ''}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setSlashIndex(index)}
                      onClick={() => runSlash(command.name)}
                    >
                      <span className="command-icon">
                        <Icon size={15} />
                      </span>
                      <span className="command-text">
                        <span className="command-name">/{command.name}</span>
                        <span className="command-desc">{command.description}</span>
                      </span>
                      {command.usage !== `/${command.name}` ? (
                        <span className="command-usage">{command.usage}</span>
                      ) : null}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        ) : null}

        {popoverPresence.mounted && shownPopover === 'project' ? (
          <div
            className={`composer-popover project-popover ${popoverPresence.closing ? 'is-closing' : ''}`}
            role="menu"
            aria-label="Choose project"
          >
            <div className="popover-title">Project</div>
            <button
              className={`popover-option ${!project ? 'selected' : ''}`}
              type="button"
              role="menuitemradio"
              aria-checked={!project}
              onClick={() => {
                onUseComputer()
                onOpenPopover(null)
              }}
            >
              <span className="popover-option-icon">
                <Monitor size={15} />
              </span>
              <span className="popover-option-text">
                <span className="popover-option-label">This computer</span>
                <span className="popover-option-desc">Work without a project folder</span>
              </span>
              {!project ? <Check size={15} className="popover-check" /> : null}
            </button>
            {projects.length > 0 ? (
              <>
                <div className="popover-divider" />
                <div className="popover-section-label">Recent projects</div>
                <div className="popover-scroll">
                  {projects.map((item) => {
                    const active = samePath(project?.path, item.path)
                    return (
                      <button
                        key={item.path}
                        className={`popover-option ${active ? 'selected' : ''}`}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        title={item.path}
                        onClick={() => {
                          onOpenProject(item.path)
                          onOpenPopover(null)
                        }}
                      >
                        <span className="popover-option-icon">
                          <Folder size={15} />
                        </span>
                        <span className="popover-option-text">
                          <span className="popover-option-label">{item.name}</span>
                          <span className="popover-option-desc">{item.path}</span>
                        </span>
                        {active ? <Check size={15} className="popover-check" /> : null}
                      </button>
                    )
                  })}
                </div>
              </>
            ) : null}
            <div className="popover-divider" />
            <button
              className="popover-option"
              type="button"
              role="menuitem"
              onClick={() => {
                onNewProject()
                onOpenPopover(null)
              }}
            >
              <span className="popover-option-icon">
                <FolderPlus size={15} />
              </span>
              <span className="popover-option-text">
                <span className="popover-option-label">New project…</span>
                <span className="popover-option-desc">Create a new project folder</span>
              </span>
            </button>
            <button
              className="popover-option"
              type="button"
              role="menuitem"
              onClick={() => {
                onChooseProject()
                onOpenPopover(null)
              }}
            >
              <span className="popover-option-icon">
                <FolderOpen size={15} />
              </span>
              <span className="popover-option-text">
                <span className="popover-option-label">Open folder…</span>
                <span className="popover-option-desc">Choose a project on this computer</span>
              </span>
            </button>
          </div>
        ) : null}

        {popoverPresence.mounted && shownPopover === 'approval' ? (
          <div
            className={`composer-popover approval-popover ${popoverPresence.closing ? 'is-closing' : ''}`}
            role="menu"
            aria-label="Approval mode"
          >
            <div className="popover-title">Approval mode</div>
            {APPROVAL_OPTIONS.map((option) => {
              const Icon = option.icon
              const active = approvalMode === option.mode
              return (
                <button
                  key={option.mode}
                  className={`popover-option ${active ? 'selected' : ''}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    onSelectApprovalMode(option.mode)
                    onOpenPopover(null)
                  }}
                >
                  <span className="popover-option-icon">
                    <Icon size={15} />
                  </span>
                  <span className="popover-option-text">
                    <span className="popover-option-label">{option.label}</span>
                    <span className="popover-option-desc">{option.description}</span>
                  </span>
                  {active ? <Check size={15} className="popover-check" /> : null}
                </button>
              )
            })}
          </div>
        ) : null}

        {popoverPresence.mounted && shownPopover === 'model' && models.length > 0 ? (
          <div
            className={`composer-popover model-switcher ${popoverPresence.closing ? 'is-closing' : ''}`}
            role="dialog"
            aria-label="Choose model"
          >
            <div className="model-switcher-body">
              <div className="provider-rail">
                <div
                  ref={providerRailRef}
                  className="provider-rail-list"
                  role="tablist"
                  aria-label="Providers"
                  aria-orientation="vertical"
                >
                  {providerGroups.map((group) => {
                    const selected = group.providerID === effectiveProviderID
                    const label = providerDisplayName(group.providerID, group.providerName)
                    return (
                      <button
                        key={group.providerID}
                        className={`provider-rail-btn ${selected ? 'active' : ''}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-label={label}
                        title={`${label} (${group.models.length})`}
                        onClick={() => setActiveProviderID(group.providerID)}
                      >
                        <ProviderLogo providerID={group.providerID} providerName={group.providerName} size={18} />
                      </button>
                    )
                  })}
                </div>
                <button
                  className="provider-rail-btn provider-rail-add"
                  type="button"
                  title="Model settings"
                  aria-label="Model settings"
                  onClick={openModelSettings}
                >
                  <Plus size={16} />
                </button>
              </div>

              <div className="model-switcher-list">
                <div className="popover-search model-switcher-search">
                  <Search size={14} />
                  <input
                    ref={modelSearchRef}
                    type="text"
                    value={modelQuery}
                    onChange={(event) => setModelQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        onOpenPopover(null)
                      } else if (event.key === 'Enter') {
                        const first = visibleModels[0]
                        if (first) {
                          event.preventDefault()
                          onSelectModel(first)
                        }
                      }
                    }}
                    placeholder="Search models..."
                    aria-label="Search models"
                  />
                  {modelQuery ? (
                    <button
                      className="popover-search-clear"
                      type="button"
                      onClick={() => setModelQuery('')}
                      aria-label="Clear search"
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>
                <div className="model-switcher-scroll">
                  {providerGroups.length === 0 ? (
                    <div className="model-switcher-empty">No models match “{modelQuery}”.</div>
                  ) : (
                    <div className="model-switcher-provider" key={effectiveProviderID ?? 'provider'}>
                      <div className="model-switcher-provider-title">
                        {providerDisplayName(
                          providerGroups.find((group) => group.providerID === effectiveProviderID)?.providerID ?? '',
                          providerGroups.find((group) => group.providerID === effectiveProviderID)?.providerName ?? '',
                        )}
                      </div>
                      {visibleModels.map((model) => {
                        const active = modelRefEquals(selectedModel, {
                          providerID: model.providerID,
                          id: model.id,
                        })
                        const switching =
                          switchingModel &&
                          switchingTo?.providerID === model.providerID &&
                          switchingTo?.id === model.id
                        return (
                          <button
                            key={`${model.providerID}/${model.id}`}
                            className={`model-switcher-item ${active ? 'selected' : ''} ${switching ? 'pending' : ''}`}
                            type="button"
                            role="option"
                            aria-selected={active}
                            aria-busy={switching}
                            title={`${providerDisplayName(model.providerID, model.providerName)} · ${model.name}`}
                            onClick={() => onSelectModel(model)}
                          >
                            <span className="model-switcher-item-icon">
                              <ProviderLogo
                                providerID={model.providerID}
                                providerName={model.providerName}
                                size={15}
                              />
                            </span>
                            <span className="model-switcher-item-name">{model.name}</span>
                            {model.isLocal ? <span className="badge badge-local">Local</span> : null}
                            {model.limitPolicy === 'unlimited-by-codeon' ? (
                              <span className="badge badge-unlimited">Unlimited</span>
                            ) : null}
                            {switching ? (
                              <Loader2 size={13} className="spin model-switcher-check model-switcher-spinner" />
                            ) : null}
                            {active && !switching ? <Check size={15} className="model-switcher-check" /> : null}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                <div className="model-switcher-foot">
                  <button className="model-settings-link" type="button" onClick={openModelSettings}>
                    <Settings size={13} />
                    <span>Model settings</span>
                  </button>
                  {models.length > 0 ? (
                    <span className="model-switcher-count">
                      {filteredModels.length} of {models.length}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="model-switcher-reasoning">
                <div className="model-reasoning-head">
                  <span>Reasoning</span>
                  <span
                    className="model-reasoning-name"
                    key={selectedModelInfo ? `${selectedModelInfo.providerID}/${selectedModelInfo.id}` : 'none'}
                    title={selectedModelInfo?.name}
                  >
                    {selectedModelInfo?.name ?? 'No model'}
                  </span>
                </div>
                <div
                  className="model-reasoning-body"
                  key={selectedModelInfo ? `${selectedModelInfo.providerID}/${selectedModelInfo.id}` : 'none'}
                >
                  {selectedModelInfo && variants.length > 0 ? (
                    <div className="reasoning-options" role="listbox" aria-label="Reasoning effort">
                      {variants.map((variant) => {
                        const active = variant === activeVariant
                        const pending = pendingVariant === variant
                        return (
                          <button
                            key={variant}
                            className={`reasoning-option ${active ? 'active' : ''} ${pending ? 'pending' : ''}`}
                            type="button"
                            role="option"
                            aria-selected={active}
                            aria-busy={pending}
                            onClick={() => {
                              if (!active) onSelectVariant(variant)
                            }}
                          >
                            <span>{variantLabel(variant)}</span>
                            {pending ? (
                              <Loader2 size={14} className="spin reasoning-option-spinner" />
                            ) : active ? (
                              <Check size={14} />
                            ) : null}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="model-reasoning-empty">
                      {selectedModelInfo
                        ? 'No reasoning options for this model.'
                        : 'Choose a model to see its reasoning options.'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <div className="composer-context">
          <button
            className={`context-btn ${openPopover === 'project' ? 'open' : ''}`}
            type="button"
            onClick={() => toggle('project')}
            aria-haspopup="menu"
            aria-expanded={openPopover === 'project'}
            title={project ? project.path : 'This computer'}
          >
            {project ? <Folder size={14} /> : <Monitor size={14} />}
            <span>{project ? project.name : 'This computer'}</span>
            <ChevronDown size={12} />
          </button>
          {!project ? (
            <button className="context-link" type="button" onClick={() => toggle('project')}>
              Choose project
            </button>
          ) : null}
        </div>

        {planBarPresence.mounted ? (
          <div className={`plan-mode-bar ${planBarPresence.closing ? 'is-closing' : ''}`} role="status">
            <ListTree size={13} />
            <span className="plan-mode-title">Plan mode</span>
            <span className="plan-mode-desc">Codeon will plan changes without editing files.</span>
            <button className="plan-mode-exit" type="button" onClick={() => onSelectApprovalMode('ask')}>
              Exit
            </button>
          </div>
        ) : null}

        <div className={`composer-box ${dragActive ? 'drag-active' : ''}`}>
          {attachedFiles.length > 0 ? (
            <div className="attached-files">
              {attachedFiles.map((file) => {
                const kind = attachmentKind(file.name, file.mime)
                return (
                  <span className="attached-chip" key={file.path} title={file.path}>
                    {kind === 'image' && file.previewUrl ? (
                      <img className="attached-chip-thumb" src={file.previewUrl} alt="" />
                    ) : kind === 'image' ? (
                      <ImageIcon size={13} />
                    ) : kind === 'video' ? (
                      <Film size={13} />
                    ) : kind === 'audio' ? (
                      <Music size={13} />
                    ) : (
                      <FileText size={13} />
                    )}
                    <span className="attached-chip-name">{file.name}</span>
                    <button
                      className="attached-chip-remove"
                      type="button"
                      onClick={() => onRemoveFile(file.path)}
                      aria-label={`Remove ${file.name}`}
                    >
                      <X size={12} />
                    </button>
                  </span>
                )
              })}
            </div>
          ) : null}
          {dragActive ? <div className="composer-drop-hint">Drop files, images, or videos here</div> : null}

          <div className={`composer-input-wrap ${commandToken ? 'has-token' : ''}`}>
            {commandToken ? (
              <div className="composer-input-mirror-clip" aria-hidden="true">
                <div className="composer-input-mirror" ref={mirrorInnerRef}>
                  <span className="slash-token">{commandToken.raw}</span>
                  <span>{commandToken.rest}</span>
                  {'\u200b'}
                </div>
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              className={`composer-input ${commandToken ? 'composer-input-overlay' : ''}`}
              rows={1}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={handleKeyDown}
              onScroll={(event) => {
                if (mirrorInnerRef.current) {
                  mirrorInnerRef.current.style.transform = `translateY(-${event.currentTarget.scrollTop}px)`
                }
              }}
              placeholder={running ? 'Codeon is working…' : 'Ask Codeon to build, fix, or explain…'}
              aria-label="Message Codeon"
            />
          </div>

          <div className="composer-toolbar">
            <div className="composer-tools-left">
              <button
                className="icon-btn attach-btn"
                type="button"
                onClick={onAttach}
                disabled={running}
                title="Attach files"
                aria-label="Attach files"
              >
                <Plus size={17} />
              </button>

              <button
                className={`toolbar-btn approval-btn ${openPopover === 'approval' ? 'open' : ''} ${approvalMode === 'plan' ? 'plan-active' : ''}`}
                type="button"
                onClick={() => toggle('approval')}
                aria-haspopup="menu"
                aria-expanded={openPopover === 'approval'}
                title="Approval mode"
              >
                <ApprovalIcon size={14} />
                <span>{approvalLabel(approvalMode)}</span>
                <ChevronDown size={12} />
              </button>
            </div>

            <div className="composer-tools-right">
              {modelState.phase === 'loading' ? (
                <span className="pill-btn model-loading-pill" role="status">
                  <Loader2 size={12} className="spin" />
                  <span>Loading models…</span>
                </span>
              ) : modelState.phase === 'empty' ? (
                <div className="model-empty-state">
                  <span className="model-empty-title">Add Models to Continue</span>
                  <button
                    className="connect-model-btn model-empty-action"
                    type="button"
                    onClick={onOpenModelSettings}
                  >
                    Models
                  </button>
                </div>
              ) : modelState.phase === 'connected-no-models' ? (
                <div className="model-empty-state">
                  <span className="model-empty-title" title={modelState.catalogError ?? undefined}>
                    No models available
                  </span>
                  <div className="model-empty-actions">
                    <button
                      className="connect-model-btn model-empty-action"
                      type="button"
                      onClick={onRetryModels}
                    >
                      <RefreshCw size={12} />
                      Retry
                    </button>
                    <button
                      className="connect-model-btn model-empty-action"
                      type="button"
                      onClick={onOpenModelSettings}
                    >
                      Models
                    </button>
                  </div>
                </div>
              ) : modelState.phase === 'error' ? (
                <div className="model-empty-state">
                  <span className="model-empty-title" title={modelState.catalogError ?? undefined}>
                    Could not load models
                  </span>
                  <div className="model-empty-actions">
                    <button
                      className="connect-model-btn model-empty-action"
                      type="button"
                      onClick={onRetryModels}
                    >
                      <RefreshCw size={12} />
                      Retry
                    </button>
                    <button
                      className="connect-model-btn model-empty-action"
                      type="button"
                      onClick={onOpenModelSettings}
                    >
                      Models
                    </button>
                  </div>
                </div>
              ) : selectedChipInfo ? (
                <div className="model-pill">
                  <button
                    className={`pill-btn model-btn ${openPopover === 'model' ? 'open' : ''}`}
                    type="button"
                    onClick={() => (hasModels ? toggle('model') : onOpenModelSettings())}
                    aria-haspopup="dialog"
                    aria-expanded={openPopover === 'model'}
                    title={`${providerDisplayName(selectedChipInfo.providerID, selectedChipInfo.providerName)} · ${selectedChipInfo.name}${
                      variants.length > 0 ? ` · ${variantLabel(activeVariant)}` : ''
                    }${selectionUnavailable ? ' · Model unavailable' : catalogUnavailable ? ' · Model list unavailable' : ''}`}
                  >
                    <span className="model-btn-swap">
                      {outgoingChip ? (
                        <span
                          className="model-chip model-chip-out"
                          key={`out-${modelChipKey(outgoingChip)}`}
                          aria-hidden="true"
                        >
                          <ProviderLogo
                            providerID={outgoingChip.info.providerID}
                            providerName={outgoingChip.info.providerName}
                            size={15}
                          />
                          <span className="model-btn-name">{outgoingChip.info.name}</span>
                          {outgoingChip.info.variants.length > 0 && outgoingChip.variant ? (
                            <span className="model-btn-variant">{variantLabel(outgoingChip.variant)}</span>
                          ) : null}
                        </span>
                      ) : null}
                      {shownChip ? (
                        <span
                          className="model-chip model-chip-in"
                          key={`in-${modelChipKey(shownChip)}`}
                        >
                          <ProviderLogo
                            providerID={shownChip.info.providerID}
                            providerName={shownChip.info.providerName}
                            size={15}
                          />
                          <span className="model-btn-name">{shownChip.info.name}</span>
                          {shownChip.info.variants.length > 0 && shownChip.variant ? (
                            <span className="model-btn-variant">{variantLabel(shownChip.variant)}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </span>
                    <span className="model-btn-trailing">
                      {selectionUnavailable || catalogUnavailable ? (
                        <CircleAlert size={12} className="model-btn-warning" />
                      ) : null}
                      <ChevronDown size={12} className={`model-btn-chevron ${switchingModel ? 'switching' : ''}`} />
                      {switchingModel ? <Loader2 size={12} className="spin model-btn-spinner" /> : null}
                    </span>
                  </button>
                </div>
              ) : switchNoteOpen && shownSwitchingTo ? (
                <span className="pill-btn model-switch-pending" role="status">
                  <Loader2 size={12} className="spin" />
                  <span>Switching to {shownSwitchingTo.name}…</span>
                </span>
              ) : hasModels ? (
                <button
                  className="pill-btn connect-model-btn model-ready-btn"
                  type="button"
                  onClick={() => onOpenPopover('model')}
                  aria-haspopup="dialog"
                  aria-expanded={openPopover === 'model'}
                >
                  <span>
                    {models.length} model{models.length === 1 ? '' : 's'} available
                  </span>
                  <ChevronDown size={12} />
                </button>
              ) : null}

              {running ? (
                <button
                  className="send-btn stop-btn"
                  type="button"
                  onClick={onStop}
                  title="Stop"
                  aria-label="Stop"
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send-btn"
                  type="button"
                  onClick={onSend}
                  disabled={!canSend}
                  title="Send"
                  aria-label="Send"
                >
                  <ArrowUp size={17} />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="composer-foot">
          <span>
            {modelState.phase === 'loading'
              ? 'Loading models…'
              : modelState.phase === 'empty'
                ? 'Add a model in Models to start chatting.'
                : modelState.phase === 'error'
                  ? 'Could not load models. Retry or open Models.'
                  : modelState.phase === 'connected-no-models'
                    ? 'No models available. Open Models to check your provider.'
                    : selectionUnavailable
                      ? 'Saved model is unavailable. Choose another model.'
                      : !hasModels
                        ? 'Add a model in Models to start chatting.'
                        : running
                          ? 'Codeon is working…'
                          : catalogUnavailable
                            ? 'Model list may be out of date. Retry in Models.'
                            : 'Enter to send · Shift+Enter for a new line · / for commands'}
          </span>
          {switchNotePresence.mounted && shownSwitchingTo ? (
            <span
              className={`model-switch-note ${switchNotePresence.closing ? 'is-closing' : ''}`}
              role="status"
            >
              <Loader2 size={12} className="spin" />
              Switching to {shownSwitchingTo.name}…
            </span>
          ) : smallLocalModelWarning(selectedModelInfo) ? (
            <span className="local-note">{smallLocalModelWarning(selectedModelInfo)}</span>
          ) : selectedModelInfo?.isLocal ? (
            <span className="local-note">Local model</span>
          ) : null}
        </div>
      </div>
    </div>
  )
}
