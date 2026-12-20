import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Cpu,
  FileCode2,
  FilePenLine,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCompare,
  Globe,
  Hammer,
  HardDrive,
  ListTree,
  Loader2,
  LogOut,
  Monitor,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'

import { applyAppearance, DEFAULT_APPEARANCE, normalizeAppearance } from './appearance'
import { buildSlashCommands, parseSlashCommand } from './commands'
import { deriveModelControl } from './model-state'
import { BackgroundJobsPanel } from './components/BackgroundJobsPanel'
import { CodeReview } from './components/CodeReview'
import { Composer } from './components/Composer'
import { DiffView } from './components/DiffView'
import { CodeonMark } from './components/Logo'
import { Markdown } from './components/Markdown'
import { usePresence, useRetained } from './components/Presence'
import { SettingsView } from './components/SettingsView'
import type {
  AppearanceSettings,
  ApprovalMode,
  AttachedFile,
  Bootstrap,
  FileDiff,
  ModelInfo,
  ModelRef,
  PermissionRequest,
  Popover,
  ProjectInfo,
  SessionInfo,
  SettingsTab,
  UiMessage,
  UiTool,
  View,
} from './types'
import {
  attachmentKind,
  basename,
  cleanMessageError,
  diffStatusClass,
  extractPermissionDiffs,
  extractToolDiffs,
  fileStatusLabel,
  formatRelativeTime,
  modelRefEquals,
  normalizeModelRef,
  parseToolInput,
  samePath,
  sanitizeError,
  sanitizeLabel,
  shortcutModifier,
  toolMeta,
  toolOutput,
  variantLabel,
} from './utils'

type EngineEvent = {
  type: 'event'
  event: string
  data: any
}

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

function outputFromContent(content: any[] | undefined): string | undefined {
  if (!Array.isArray(content)) return undefined
  const text = content
    .filter((item: any) => item?.type === 'text')
    .map((item: any) => String(item.text ?? ''))
    .join('\n')
  const files = content
    .filter((item: any) => item?.type === 'file')
    .map((item: any) => String(item.name || item.uri || 'file'))
  const combined = [text, files.length ? `Files: ${files.join(', ')}` : ''].filter(Boolean).join('\n')
  return combined || undefined
}

function toolIcon(name: string) {
  if (name === 'shell') return Terminal
  if (name === 'write' || name === 'edit' || name === 'patch') return FilePenLine
  if (name === 'read') return FileText
  if (name === 'grep' || name === 'glob') return Search
  if (name === 'webfetch') return Globe
  if (name === 'task') return Bot
  return Wrench
}

const PROJECT_TEMPLATES = [
  { id: 'blank', name: 'Blank', description: 'An empty folder.', icon: Folder },
  { id: 'website', name: 'Website', description: 'HTML, CSS, and JavaScript starter page.', icon: Globe },
  { id: 'node-ts', name: 'Node + TypeScript', description: 'package.json, tsconfig.json, and src/index.ts.', icon: Terminal },
  { id: 'python', name: 'Python', description: 'main.py, requirements.txt, and README.md.', icon: FileCode2 },
] as const

type ProjectTemplate = (typeof PROJECT_TEMPLATES)[number]['id']

function ReasoningBlock({ text, streaming }: { text: string; streaming: boolean }) {
  const [open, setOpen] = useState(streaming)
  useEffect(() => {
    if (streaming) setOpen(true)
  }, [streaming])
  const bodyPresence = usePresence(open, 180)
  return (
    <div className={`reasoning-block ${open ? 'open' : ''}`}>
      <button
        className="reasoning-toggle"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <ChevronRight size={14} className={`reasoning-chevron ${open ? 'rotated' : ''}`} />
        <span>Reasoning</span>
        {streaming ? <Loader2 size={12} className="spin" /> : null}
      </button>
      {bodyPresence.mounted ? (
        <div className={`detail-collapse ${bodyPresence.closing ? 'is-closing' : ''}`} aria-hidden={!open}>
          <div className="detail-collapse-inner">
            <div className="reasoning-text">{text}</div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ToolCard({ tool }: { tool: UiTool }) {
  const input = parseToolInput(tool.input)
  const meta = toolMeta(tool.name, input)
  const output = toolOutput(tool)
  const diffs = extractToolDiffs(tool)
  const Icon = toolIcon(tool.name)
  const images = (Array.isArray(tool.content) ? tool.content : []).filter(
    (item: any) => item?.type === 'file' && typeof item.uri === 'string' && item.uri.startsWith('data:image/'),
  )
  const hasImage = images.length > 0
  const [open, setOpen] = useState(tool.status === 'error' || hasImage)

  useEffect(() => {
    if (tool.status === 'error') setOpen(true)
  }, [tool.status])

  useEffect(() => {
    if (hasImage) setOpen(true)
  }, [hasImage])
  const bodyPresence = usePresence(open, 180)

  let inputText = ''
  if (typeof input === 'string') inputText = input
  else if (input && typeof input === 'object' && Object.keys(input).length > 0) {
    try {
      inputText = JSON.stringify(input, null, 2)
    } catch {
      inputText = String(input)
    }
  }
  if (inputText.length > 4000) inputText = `${inputText.slice(0, 4000)}\n…`

  return (
    <div className={`tool-card tool-${tool.status}`} data-tool={tool.name}>
      <button
        className="tool-head"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <span className="tool-icon">
          <Icon size={14} />
        </span>
        <span className="tool-label">{meta.label}</span>
        {meta.target ? (
          <span className="tool-target" title={meta.target}>
            {meta.target}
          </span>
        ) : null}
        <span className={`tool-status tool-status-${tool.status}`}>
          {tool.status === 'running' ? (
            <>
              <Loader2 size={12} className="spin" />
              <span>Running</span>
            </>
          ) : tool.status === 'error' ? (
            <>
              <XCircle size={12} />
              <span>Failed</span>
            </>
          ) : (
            <>
              <Check size={12} />
              <span>Done</span>
            </>
          )}
        </span>
        <ChevronRight size={13} className={`tool-chevron ${open ? 'rotated' : ''}`} />
      </button>
      {bodyPresence.mounted ? (
        <div className={`detail-collapse ${bodyPresence.closing ? 'is-closing' : ''}`} aria-hidden={!open}>
          <div className="detail-collapse-inner">
            <div className="tool-body">
          {inputText ? (
            <div className="tool-section">
              <div className="tool-section-label">Input</div>
              <pre className="tool-pre">{inputText}</pre>
            </div>
          ) : null}
          {diffs.map((diff) => (
            <div className="tool-section" key={diff.file}>
              <div className="tool-section-label">{diff.file}</div>
              <DiffView patch={diff.patch} maxLines={200} />
            </div>
          ))}
          {images.map((item: any, index: number) => (
            <div className="tool-section" key={`image-${index}`}>
              <div className="tool-section-label">Image</div>
              <img className="tool-image" src={item.uri} alt={item.name || 'Image preview'} />
            </div>
          ))}
          {output ? (
            <div className="tool-section">
              <div className="tool-section-label">Output</div>
              <pre className="tool-pre">{output.length > 6000 ? `${output.slice(0, 6000)}\n…` : output}</pre>
            </div>
          ) : null}
          {tool.error ? (
            <div className="tool-error" role="alert">
              <CircleAlert size={14} />
              <span>{cleanMessageError(tool.error)}</span>
            </div>
          ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function settleTools(tools: UiTool[], outcome: 'done' | 'error', errorText?: string): UiTool[] {
  if (!tools.some((tool) => tool.status === 'running')) return tools
  return tools.map((tool) =>
    tool.status === 'running'
      ? {
          ...tool,
          status: outcome,
          ...(outcome === 'error' ? { error: tool.error ?? errorText ?? 'The tool did not finish.' } : {}),
        }
      : tool,
  )
}

function modelLabelFor(ref: string | undefined, models: ModelInfo[]): string | undefined {
  if (!ref) return undefined
  const slash = ref.indexOf('/')
  if (slash < 0) return ref
  const providerID = ref.slice(0, slash)
  const id = ref.slice(slash + 1)
  const match = models.find((model) => model.providerID === providerID && model.id === id)
  return match ? match.name : sanitizeLabel(ref)
}

/** Drop variants the model no longer offers (for example old low/medium/high local variants). */
function resolveModelVariant(ref: ModelRef | null, models: ModelInfo[]): ModelRef | null {
  if (!ref) return null
  const info = models.find((model) => model.providerID === ref.providerID && model.id === ref.id)
  if (!info) return ref
  if (ref.variant && info.variants.includes(ref.variant)) return ref
  const fallback =
    info.defaultVariant && info.variants.includes(info.defaultVariant) ? info.defaultVariant : undefined
  return fallback
    ? { providerID: ref.providerID, id: ref.id, variant: fallback }
    : { providerID: ref.providerID, id: ref.id }
}

function AssistantMessage({
  message,
  modelLabel,
  isLast = false,
  turnRunning = false,
}: {
  message: UiMessage
  modelLabel?: string
  isLast?: boolean
  turnRunning?: boolean
}) {
  const streaming = message.status === 'streaming'
  const hasContent = Boolean(message.text || message.reasoning || message.tools.length > 0)
  const errorText = message.error ? cleanMessageError(message.error) : null
  const showError = Boolean(errorText && errorText !== 'Stopped.')
  const stopped = message.status === 'cancelled' || errorText === 'Stopped.'

  return (
    <div className="msg-row assistant">
      <div className="assistant-avatar">
        <CodeonMark size={22} alt="Codeon" />
      </div>
      <div className="assistant-body">
        <div className="assistant-head">
          <span className="assistant-name">Codeon</span>
          {message.model ? <span className="assistant-meta">{modelLabel ?? message.model}</span> : null}
        </div>
        {message.reasoning ? <ReasoningBlock text={message.reasoning} streaming={streaming && !message.text} /> : null}
        {message.tools.length > 0 ? (
          <div className="tool-list">
            {message.tools.map((tool) => (
              <ToolCard key={tool.id} tool={tool} />
            ))}
          </div>
        ) : null}
        {message.text ? (
          <div className={`assistant-text ${streaming && message.writing ? 'is-writing' : ''}`}>
            <Markdown text={message.text} />
          </div>
        ) : null}
        {streaming && !hasContent ? (
          <div className="typing-row" aria-label="Codeon is working">
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
          </div>
        ) : null}
        {showError ? (
          <div className="message-error" role="alert">
            <CircleAlert size={15} />
            <span>{errorText}</span>
          </div>
        ) : null}
        {message.status === 'error' && !showError && !stopped ? (
          <div className="message-error" role="alert">
            <CircleAlert size={15} />
            <span>The task stopped with an error.</span>
          </div>
        ) : null}
        {stopped && !showError ? <div className="message-muted">Stopped.</div> : null}
        {isLast && !turnRunning && message.status === 'done' && !message.text.trim() ? (
          <div className="message-muted">
            {message.tools.length > 0
              ? 'The model finished its actions but wrote no answer. Ask it to summarize what it did.'
              : message.reasoning
                ? 'The model thought about this but wrote no answer. Try again, or choose a different model.'
                : 'The model returned an empty reply. Try again, or choose a different model.'}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function PermissionCard({
  request,
  onReply,
}: {
  request: PermissionRequest
  onReply: (decision: 'once' | 'always' | 'reject') => Promise<void>
}) {
  const [busy, setBusy] = useState<'once' | 'always' | 'reject' | null>(null)
  const diffs = extractPermissionDiffs(request)
  const action = request.action
  const title =
    action === 'edit'
      ? 'Allow file changes?'
      : action === 'shell'
        ? 'Allow this command?'
          : action === 'read'
            ? 'Allow reading files?'
            : `Allow ${action}?`
  const Icon = action === 'shell' ? Terminal : action === 'edit' ? FilePenLine : ShieldAlert

  const reply = async (decision: 'once' | 'always' | 'reject') => {
    setBusy(decision)
    try {
      await onReply(decision)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="permission-card" role="alertdialog" aria-label={title}>
      <div className="permission-head">
        <span className="permission-icon">
          <Icon size={17} />
        </span>
        <div>
          <div className="permission-kicker">Approval needed</div>
          <div className="permission-title">{title}</div>
        </div>
      </div>
      {request.resources?.length > 0 ? (
        <div className="permission-resources">
          {request.resources.map((resource, index) => (
            <code key={`${resource}-${index}`}>{resource}</code>
          ))}
        </div>
      ) : null}
      {diffs.map((diff) => (
        <div className="permission-diff" key={diff.file}>
          <div className="permission-diff-head">
            <span>{diff.file}</span>
            <span className="review-file-stats">
              <span className="stat-add">+{diff.additions}</span>
              <span className="stat-del">-{diff.deletions}</span>
            </span>
          </div>
          <DiffView patch={diff.patch} maxLines={160} />
        </div>
      ))}
      <div className="permission-actions">
        <button
          className="btn btn-primary btn-small"
          type="button"
          onClick={() => void reply('once')}
          disabled={busy !== null}
        >
          {busy === 'once' ? <Loader2 size={13} className="spin" /> : <Check size={13} />}
          Allow once
        </button>
        <button
          className="btn btn-secondary btn-small"
          type="button"
          onClick={() => void reply('always')}
          disabled={busy !== null}
        >
          {busy === 'always' ? <Loader2 size={13} className="spin" /> : <ShieldCheck size={13} />}
          Always allow
        </button>
        <button
          className="btn btn-ghost btn-small danger"
          type="button"
          onClick={() => void reply('reject')}
          disabled={busy !== null}
        >
          {busy === 'reject' ? <Loader2 size={13} className="spin" /> : <X size={13} />}
          Deny
        </button>
      </div>
    </div>
  )
}

function PlanApprovalCard({
  onApprove,
  onDismiss,
  closing,
}: {
  onApprove: () => void
  onDismiss: () => void
  closing?: boolean
}) {
  return (
    <div className={`plan-approval-card ${closing ? 'is-closing' : ''}`} role="group" aria-label="Plan ready">
      <div className="plan-approval-head">
        <span className="plan-approval-icon">
          <ListTree size={17} />
        </span>
        <div>
          <div className="plan-approval-kicker">Plan ready</div>
          <div className="plan-approval-title">Build this plan?</div>
        </div>
      </div>
      <div className="plan-approval-desc">
        Approve to switch to Build mode and start implementing this plan.
      </div>
      <div className="plan-approval-actions">
        <button className="btn btn-primary btn-small" type="button" onClick={onApprove}>
          <Hammer size={13} />
          Build the plan
        </button>
        <button className="btn btn-ghost btn-small" type="button" onClick={onDismiss}>
          Keep planning
        </button>
      </div>
    </div>
  )
}

function SessionChanges({
  diffs,
  onOpenReview,
  closing = false,
}: {
  diffs: FileDiff[]
  onOpenReview: () => void
  closing?: boolean
}) {
  return (
    <div className={`session-changes ${closing ? 'is-closing' : ''}`}>
      <div className="session-changes-head">
        <div>
          <div className="session-changes-title">Changes in this chat</div>
          <div className="session-changes-sub">
            {diffs.length} file{diffs.length === 1 ? '' : 's'} changed
          </div>
        </div>
        <button className="btn btn-secondary btn-small" type="button" onClick={onOpenReview}>
          <GitCompare size={13} />
          Open Code Review
        </button>
      </div>
      <div className="session-change-list">
        {diffs.map((diff) => (
          <details className="session-change" key={diff.file}>
            <summary>
              <span className={`status-badge ${diffStatusClass(diff.status)}`}>{fileStatusLabel(diff.status)}</span>
              <span className="session-change-file">{diff.file}</span>
              <span className="review-file-stats">
                <span className="stat-add">+{diff.additions}</span>
                <span className="stat-del">-{diff.deletions}</span>
              </span>
              <ChevronRight size={13} className="session-change-chevron" />
            </summary>
            <DiffView patch={diff.patch} maxLines={300} />
          </details>
        ))}
      </div>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-logo">
        <CodeonMark size={38} alt="Codeon" />
      </div>
      <h1>What should we build?</h1>
    </div>
  )
}

function BootScreen() {
  return (
    <div className="boot-screen">
      <CodeonMark size={52} alt="Codeon" />
      <div className="boot-text">Starting Codeon…</div>
      <Loader2 size={18} className="spin boot-spinner" />
    </div>
  )
}

function ErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="boot-screen">
      <CodeonMark size={52} alt="Codeon" />
      <div className="boot-title">Codeon could not start</div>
      <div className="boot-error">{message}</div>
      <button className="btn btn-primary" type="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

function SidebarButton({
  icon,
  label,
  active,
  collapsed,
  onClick,
  title,
}: {
  icon: ReactNode
  label: string
  active?: boolean
  collapsed: boolean
  onClick: () => void
  title?: string
}) {
  return (
    <button
      className={`nav-item ${active ? 'active' : ''}`}
      type="button"
      onClick={onClick}
      title={title ?? label}
      aria-current={active ? 'page' : undefined}
    >
      <span className="nav-icon">{icon}</span>
      {!collapsed ? <span className="nav-label">{label}</span> : null}
    </button>
  )
}

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null)
  const [loading, setLoading] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)
  const [refreshingCatalog, setRefreshingCatalog] = useState(false)
  const [view, setView] = useState<View>('chat')
  const [currentProject, setCurrentProject] = useState<ProjectInfo | null>(null)
  const [selectedModel, setSelectedModel] = useState<ModelRef | null>(null)
  const [switchingModel, setSwitchingModel] = useState<ModelRef | null>(null)
  const [contextMarker, setContextMarker] = useState<{
    sessionID: string
    afterMessageId: string
    model: ModelRef
  } | null>(null)
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('ask')
  const [appearance, setAppearance] = useState<AppearanceSettings>(DEFAULT_APPEARANCE)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [sessionSearch, setSessionSearch] = useState('')
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [permissions, setPermissions] = useState<PermissionRequest[]>([])
  const [sessionDiffs, setSessionDiffs] = useState<FileDiff[]>([])
  const [running, setRunning] = useState(false)
  const [draft, setDraft] = useState('')
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const [settingsReturnView, setSettingsReturnView] = useState<'chat' | 'review' | 'jobs'>('chat')
  const [notice, setNotice] = useState<string | null>(null)
  const [openPopover, setOpenPopover] = useState<Popover>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [planReady, setPlanReady] = useState(false)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [deleteChatTarget, setDeleteChatTarget] = useState<SessionInfo | null>(null)
  const [deletingChat, setDeletingChat] = useState(false)
  const [removeProjectTarget, setRemoveProjectTarget] = useState<ProjectInfo | null>(null)
  const [removingProject, setRemovingProject] = useState(false)
  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [newProjectParent, setNewProjectParent] = useState('')
  const [newProjectTemplate, setNewProjectTemplate] = useState<ProjectTemplate>('blank')
  const [newProjectError, setNewProjectError] = useState<string | null>(null)
  const [creatingProject, setCreatingProject] = useState(false)

  const activeSessionIdRef = useRef<string | null>(null)
  const runningRef = useRef(false)
  const pendingAssistantIdRef = useRef<string | null>(null)
  const executionErrorRef = useRef<string | null>(null)
  const sessionSearchRef = useRef('')
  const sessionSearchInputRef = useRef<HTMLInputElement | null>(null)
  const variantTimerRef = useRef<number | null>(null)
  const modelSwitchRequestRef = useRef(0)
  const switchingModelRef = useRef<ModelRef | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const planTurnRef = useRef(false)
  const prevRunningRef = useRef(false)
  const lastFinalizeRef = useRef<{ sessionID: string; at: number } | null>(null)
  const renameCancelRef = useRef(false)
  const messagesRef = useRef<UiMessage[]>([])
  const appearanceRef = useRef<AppearanceSettings>(DEFAULT_APPEARANCE)
  const appearanceSaveTimerRef = useRef<number | null>(null)
  const localLoadingNoticeRef = useRef(false)
  messagesRef.current = messages
  appearanceRef.current = appearance
  switchingModelRef.current = switchingModel
  const settingsPresence = usePresence(view === 'settings', 220)

  useEffect(() => {
    applyAppearance(appearance)
  }, [appearance])

  useEffect(() => {
    return () => {
      if (appearanceSaveTimerRef.current) window.clearTimeout(appearanceSaveTimerRef.current)
    }
  }, [])

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    const next = normalizeAppearance({ ...appearanceRef.current, ...patch })
    appearanceRef.current = next
    setAppearance(next)
    if (appearanceSaveTimerRef.current) window.clearTimeout(appearanceSaveTimerRef.current)
    appearanceSaveTimerRef.current = window.setTimeout(() => {
      appearanceSaveTimerRef.current = null
      void window.codeon.request('settings.update', { appearance: next }).catch(() => undefined)
    }, 150)
  }, [])

  const openSettings = useCallback(
    (tab: SettingsTab = 'general') => {
      setSettingsReturnView((previous) =>
        view === 'settings' ? previous : view === 'review' || view === 'jobs' ? view : 'chat',
      )
      setSettingsTab(tab)
      setView('settings')
      setOpenPopover(null)
    },
    [view],
  )

  const closeSettings = useCallback(() => {
    setView(settingsReturnView)
  }, [settingsReturnView])

  const slashCommands = useMemo(() => buildSlashCommands(boot?.commands), [boot?.commands])

  const updateAssistant = useCallback((messageID: string, updater: (message: UiMessage) => UiMessage) => {
    if (!messageID) return
    setMessages((previous) => {
      const index = previous.findIndex((message) => message.id === messageID)
      if (index === -1) {
        const base: UiMessage = {
          id: messageID,
          role: 'assistant',
          text: '',
          reasoning: '',
          tools: [],
          createdAt: Date.now(),
          // Late events after the turn ends must not revive a streaming caret.
          status: runningRef.current ? 'streaming' : 'done',
          writing: false,
        }
        return [...previous, updater(base)]
      }
      const next = previous.slice()
      next[index] = updater(next[index]!)
      return next
    })
  }, [])

  const updateTool = useCallback(
    (messageID: string, toolID: string, updater: (tool: UiTool) => UiTool) => {
      if (!messageID || !toolID) return
      updateAssistant(messageID, (message) => {
        const index = message.tools.findIndex((tool) => tool.id === toolID)
        if (index === -1) {
          const base: UiTool = {
            id: toolID,
            name: 'tool',
            input: '',
            status: 'running',
            createdAt: Date.now(),
          }
          return { ...message, tools: [...message.tools, updater(base)] }
        }
        const tools = message.tools.slice()
        tools[index] = updater(tools[index]!)
        return { ...message, tools }
      })
    },
    [updateAssistant],
  )

  const refreshSessions = useCallback(async (search?: string) => {
    try {
      const result = await window.codeon.request('sessions.list', {
        search: search ?? sessionSearchRef.current,
      })
      setSessions((result?.sessions ?? []) as SessionInfo[])
    } catch {
      // Session list refresh is best effort.
    }
  }, [])

  const refreshDiffs = useCallback(async (sessionID: string) => {
    try {
      const result = await window.codeon.request('diffs.session', { sessionID })
      if (activeSessionIdRef.current === sessionID) {
        setSessionDiffs((result?.diffs ?? []) as FileDiff[])
      }
    } catch {
      // Diff refresh is best effort.
    }
  }, [])

  const finalizeActive = useCallback(
    (outcome: 'succeeded' | 'failed' | 'interrupted', error?: string) => {
      setRunning(false)
      runningRef.current = false
      const pendingId = pendingAssistantIdRef.current
      pendingAssistantIdRef.current = null
      const toolOutcome: 'done' | 'error' = outcome === 'failed' ? 'error' : 'done'
      const finalStatus: UiMessage['status'] =
        outcome === 'failed' ? 'error' : outcome === 'interrupted' ? 'cancelled' : 'done'
      setMessages((previous) => {
        let next = previous
        if (pendingId) {
          next = next.map((message) =>
            message.id === pendingId
              ? {
                  ...message,
                  status: finalStatus,
                  writing: false,
                  tools: settleTools(message.tools, toolOutcome, error),
                  error: outcome === 'failed' ? (error ?? message.error ?? 'The task failed.') : undefined,
                }
              : message,
          )
        }
        next = next.map((message) => {
          if (message.role !== 'assistant') return message
          const streaming = message.status === 'streaming'
          const tools = settleTools(message.tools, toolOutcome, error)
          if (!streaming && tools === message.tools) return message
          if (!streaming) return { ...message, tools }
          if (outcome === 'failed') {
            return {
              ...message,
              status: 'error',
              writing: false,
              tools,
              error: message.error ?? error ?? 'The task failed.',
            }
          }
          if (outcome === 'interrupted') return { ...message, status: 'cancelled', writing: false, tools }
          return { ...message, status: 'done', writing: false, tools }
        })
        if (outcome === 'succeeded' && pendingId) {
          next = next.filter(
            (message) =>
              !(message.id === pendingId && !message.text && !message.reasoning && message.tools.length === 0),
          )
        }
        return next
      })
      setPermissions([])
      const sessionID = activeSessionIdRef.current
      const now = Date.now()
      const duplicateFinalize = Boolean(
        sessionID &&
          lastFinalizeRef.current?.sessionID === sessionID &&
          now - lastFinalizeRef.current.at < 500 &&
          !pendingId,
      )
      if (sessionID && !duplicateFinalize) {
        lastFinalizeRef.current = { sessionID, at: now }
        void refreshSessions()
        void refreshDiffs(sessionID)
        // Reconcile the displayed turn with the saved transcript so a late or missed
        // event can never leave the chat without the agent's final answer.
        void window.codeon
          .request('sessions.messages', { sessionID })
          .then((result) => {
            if (activeSessionIdRef.current !== sessionID || runningRef.current) return
            if (Array.isArray(result?.messages)) setMessages(result.messages as UiMessage[])
            if (Array.isArray(result?.permissions)) setPermissions(result.permissions as PermissionRequest[])
          })
          .catch(() => undefined)
      }
    },
    [refreshDiffs, refreshSessions],
  )

  const handleEvent = useCallback(
    (envelope: EngineEvent) => {
      const { event, data } = envelope
      const sessionID =
        typeof data?.sessionID === 'string'
          ? data.sessionID
          : typeof data?.request?.sessionID === 'string'
            ? data.request.sessionID
            : undefined
      const active = activeSessionIdRef.current
      const isActive = Boolean(sessionID && active && sessionID === active)

      switch (event) {
        case 'engine.connected':
          setBoot((previous) =>
            previous ? { ...previous, engine: { ...previous.engine, connected: true } } : previous,
          )
          break
        case 'engine.exit':
          setRunning(false)
          runningRef.current = false
          setBanner('Codeon engine stopped. Close and reopen Codeon to start it again.')
          break
        case 'model.confirmed': {
          const confirmed = normalizeModelRef(data?.model)
          if (!confirmed) break
          const pending = switchingModelRef.current
          if (pending && !modelRefEquals(pending, confirmed)) break
          setSelectedModel(confirmed)
          if (pending && modelRefEquals(pending, confirmed)) {
            switchingModelRef.current = null
            setSwitchingModel(null)
          }
          const confirmedSessionID = typeof data?.sessionID === 'string' ? data.sessionID : null
          if (confirmedSessionID && confirmedSessionID === activeSessionIdRef.current) {
            if (data?.contextReset) {
              const lastMessage = messagesRef.current[messagesRef.current.length - 1]
              if (lastMessage) {
                setContextMarker({ sessionID: confirmedSessionID, afterMessageId: lastMessage.id, model: confirmed })
              }
            }
          }
          break
        }
        case 'model.selection': {
          if (!data?.model && !activeSessionIdRef.current) setSelectedModel(null)
          break
        }
        case 'local.engine': {
          const loading = typeof data?.loadingModelId === 'string' && data.loadingModelId ? data.loadingModelId : null
          if (loading) {
            localLoadingNoticeRef.current = true
            setNotice(`Loading local model ${loading}…`)
          } else if (localLoadingNoticeRef.current) {
            localLoadingNoticeRef.current = false
            setNotice(null)
          }
          break
        }
        case 'session.created':
          void refreshSessions()
          break
        case 'session.renamed': {
          const title = String(data?.title ?? '')
          if (sessionID) {
            setSessions((previous) =>
              previous.map((session) =>
                session.id === sessionID ? { ...session, title: title || session.title } : session,
              ),
            )
          }
          break
        }
        case 'session.execution.started':
          if (isActive) {
            setRunning(true)
            runningRef.current = true
            setBanner(null)
          }
          break
        case 'session.step.started': {
          if (!isActive) break
          const messageID = String(data?.messageID ?? '')
          if (!messageID) break
          const pendingId = pendingAssistantIdRef.current
          pendingAssistantIdRef.current = null
          if (contextMarker) {
            setContextMarker((previous) => (previous && previous.sessionID === sessionID ? null : previous))
          }
          setMessages((previous) => {
            const model = data?.model ? `${data.model.providerID}/${data.model.id}` : undefined
            const agent = data?.agent ? String(data.agent) : undefined
            const receipt = data?.receipt ?? undefined
            // A new step ends any older step that is still marked as streaming, so its caret and spinners stop.
            const next = previous.map((message) => {
              if (message.role !== 'assistant' || message.status !== 'streaming') return message
              if (message.id === pendingId || message.id === messageID) return message
              return {
                ...message,
                status: 'done' as const,
                writing: false,
                tools: settleTools(message.tools, 'done'),
              }
            })
            if (pendingId) {
              const index = next.findIndex((message) => message.id === pendingId)
              if (index !== -1) {
                if (pendingId === messageID) return next
                next[index] = { ...next[index]!, id: messageID, status: 'streaming', writing: false, model, agent, ...(receipt ? { receipt } : {}) }
                return next
              }
            }
            if (next.some((message) => message.id === messageID)) return next
            return [
              ...next,
              {
                id: messageID,
                role: 'assistant',
                text: '',
                reasoning: '',
                tools: [],
                createdAt: Date.now(),
                status: 'streaming',
                writing: false,
                model,
                agent,
                ...(receipt ? { receipt } : {}),
              },
            ]
          })
          setRunning(true)
          runningRef.current = true
          break
        }
        case 'session.text.delta':
          if (isActive) {
            updateAssistant(String(data?.messageID ?? ''), (message) => ({
              ...message,
              text: message.text + String(data?.delta ?? ''),
              writing: runningRef.current,
            }))
          }
          break
        case 'session.text.ended':
          if (isActive) {
            updateAssistant(String(data?.messageID ?? ''), (message) => ({
              ...message,
              text: typeof data?.text === 'string' ? data.text : message.text,
              writing: false,
            }))
          }
          break
        case 'session.reasoning.delta':
          if (isActive) {
            updateAssistant(String(data?.messageID ?? ''), (message) => ({
              ...message,
              reasoning: message.reasoning + String(data?.delta ?? ''),
            }))
          }
          break
        case 'session.reasoning.ended':
          if (isActive) {
            updateAssistant(String(data?.messageID ?? ''), (message) => ({
              ...message,
              reasoning: typeof data?.text === 'string' ? data.text : message.reasoning,
            }))
          }
          break
        case 'session.tool.input.started':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              name: String(data?.name ?? tool.name),
              input: typeof tool.input === 'string' ? tool.input : '',
              status: 'running',
            }))
            updateAssistant(String(data?.messageID ?? ''), (message) => ({ ...message, writing: false }))
          }
          break
        case 'session.tool.input.delta':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              input:
                typeof tool.input === 'string'
                  ? tool.input + String(data?.delta ?? '')
                  : String(data?.delta ?? ''),
            }))
          }
          break
        case 'session.tool.input.ended':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              input: parseToolInput(String(data?.text ?? tool.input ?? '')),
            }))
          }
          break
        case 'session.tool.called':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              name: String(data?.name ?? tool.name),
              input: data?.input ?? tool.input,
              status: 'running',
            }))
            updateAssistant(String(data?.messageID ?? ''), (message) => ({ ...message, writing: false }))
          }
          break
        case 'session.tool.progress':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              metadata: data?.metadata ?? tool.metadata,
            }))
          }
          break
        case 'session.tool.success':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              status: 'done',
              output: outputFromContent(data?.content) ?? tool.output,
              metadata: data?.metadata ?? tool.metadata,
              content: data?.content ?? tool.content,
            }))
          }
          break
        case 'session.tool.failed':
          if (isActive) {
            updateTool(String(data?.messageID ?? ''), String(data?.toolCallID ?? ''), (tool) => ({
              ...tool,
              status: 'error',
              error: data?.error?.message ?? 'The tool failed.',
              output: outputFromContent(data?.content) ?? tool.output,
              metadata: data?.metadata ?? tool.metadata,
              content: data?.content ?? tool.content,
            }))
          }
          break
        case 'session.step.failed':
          if (isActive) {
            updateAssistant(String(data?.messageID ?? ''), (message) => ({
              ...message,
              status: 'error',
              writing: false,
              tools: settleTools(message.tools, 'error', data?.error?.message ?? 'The step failed.'),
              error: data?.error?.message ?? 'The step failed.',
            }))
          }
          break
        case 'session.execution.failed':
          if (isActive) {
            executionErrorRef.current = data?.error?.message ?? 'The task failed.'
            finalizeActive('failed', executionErrorRef.current ?? undefined)
          }
          break
        case 'session.execution.interrupted':
          if (isActive) finalizeActive('interrupted')
          break
        case 'session.execution.succeeded':
          if (isActive) finalizeActive('succeeded')
          break
        case 'session.idle':
          if (isActive) {
            const outcome =
              data?.outcome === 'failed'
                ? 'failed'
                : data?.outcome === 'interrupted'
                  ? 'interrupted'
                  : 'succeeded'
            finalizeActive(outcome, executionErrorRef.current ?? undefined)
            executionErrorRef.current = null
          }
          break
        case 'permission.asked': {
          if (!isActive) break
          const request = data?.request as PermissionRequest | undefined
          if (request?.id) {
            setPermissions((previous) =>
              previous.some((item) => item.id === request.id) ? previous : [...previous, request],
            )
          }
          break
        }
        case 'permission.replied':
          setPermissions((previous) => previous.filter((item) => item.id !== String(data?.requestID ?? '')))
          break
        case 'session.retry.scheduled':
          if (isActive) setBanner('The model request failed. Retrying…')
          break
        case 'session.compaction.started':
          if (isActive) setNotice('Compacting conversation…')
          break
        case 'session.compaction.ended':
          if (isActive) setNotice('Conversation compacted.')
          break
        case 'session.compaction.failed':
          if (isActive) {
            setNotice(null)
            setBanner(data?.error?.message ?? 'Compaction failed.')
          }
          break
        case 'session.model.selected': {
          if (!sessionID || sessionID !== active) break
          const model = normalizeModelRef(data?.model)
          if (!model) break
          const pending = switchingModelRef.current
          if (pending && !modelRefEquals(pending, model)) break
          setSelectedModel(model)
          break
        }
        case 'session.deleted':
          void refreshSessions()
          if (sessionID && active === sessionID) {
            activeSessionIdRef.current = null
            setActiveSessionId(null)
            setMessages([])
            setPermissions([])
            setSessionDiffs([])
            setRunning(false)
            runningRef.current = false
            pendingAssistantIdRef.current = null
            planTurnRef.current = false
            setPlanReady(false)
            setEditingSessionId(null)
          }
          break
        default:
          break
      }
    },
    [contextMarker, finalizeActive, refreshDiffs, refreshSessions, updateAssistant, updateTool],
  )

  const applySnapshot = useCallback((snapshot: Bootstrap, preserveProject = false) => {
    setBoot(snapshot)
    if ((snapshot as Bootstrap & { notice?: string }).notice) setNotice((snapshot as any).notice)
    setSessions(snapshot.sessions ?? [])
    const confirmed = normalizeModelRef(snapshot.settings.selectedModel)
    const pending = switchingModelRef.current
    if (!pending) {
      setSelectedModel(confirmed)
    } else if (confirmed && modelRefEquals(pending, confirmed)) {
      setSelectedModel(confirmed)
      switchingModelRef.current = null
      setSwitchingModel(null)
    }
    setApprovalMode(snapshot.settings.approvalMode ?? 'ask')
    if (snapshot.settings.appearance) {
      const nextAppearance = normalizeAppearance(snapshot.settings.appearance)
      appearanceRef.current = nextAppearance
      setAppearance(nextAppearance)
    }
    if (!preserveProject) {
      if (snapshot.settings.lastProject) {
        setCurrentProject({
          path: snapshot.settings.lastProject,
          name: basename(snapshot.settings.lastProject),
        })
      } else {
        setCurrentProject(null)
      }
    }
  }, [])

  const loadBootstrap = useCallback(async () => {
    setLoading(true)
    setBootError(null)
    try {
      const snapshot = (await window.codeon.request('bootstrap')) as Bootstrap
      applySnapshot(snapshot)
    } catch (error) {
      setBootError(sanitizeError(error))
    } finally {
      setLoading(false)
    }
  }, [applySnapshot])

  const handleEventRef = useRef(handleEvent)
  handleEventRef.current = handleEvent

  useEffect(() => {
    const unsubscribe = window.codeon.onEvent((envelope) => handleEventRef.current(envelope))
    void loadBootstrap()
    return unsubscribe
  }, [loadBootstrap])

  useEffect(() => {
    let timer: number | null = null
    const unsubscribe = window.codeon.onEvent((envelope) => {
      if (envelope.event !== 'local.library') return
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        void window.codeon
          .request('local.sync')
          .then((snapshot) => {
            if (snapshot && snapshot.settings) applySnapshot(snapshot as Bootstrap, true)
          })
          .catch(() => undefined)
      }, 800)
    })
    return () => {
      if (timer) window.clearTimeout(timer)
      unsubscribe()
    }
  }, [applySnapshot])

  useEffect(() => {
    sessionSearchRef.current = sessionSearch
    const timer = window.setTimeout(() => {
      void refreshSessions(sessionSearch)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [boot?.engine?.workspaceDir, currentProject?.path, refreshSessions, sessionSearch])

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    messagesEndRef.current?.scrollIntoView({ block: 'end', behavior: reduced ? 'auto' : 'smooth' })
  }, [messages, permissions])

  useEffect(() => {
    return () => {
      if (variantTimerRef.current) window.clearTimeout(variantTimerRef.current)
    }
  }, [])

  const refreshCatalog = useCallback(async () => {
    setRefreshingCatalog(true)
    try {
      const snapshot = (await window.codeon.request('runtime.refresh')) as Bootstrap
      applySnapshot(snapshot, true)
    } finally {
      setRefreshingCatalog(false)
    }
  }, [applySnapshot])

  const retryModels = useCallback(() => {
    void refreshCatalog().catch((error) => setBanner(sanitizeError(error)))
  }, [refreshCatalog])

  const handleConnected = useCallback(
    (snapshot: Bootstrap) => {
      applySnapshot(snapshot, true)
      setBanner(null)
    },
    [applySnapshot],
  )

  const clearAttachedFiles = useCallback(() => {
    setAttachedFiles((previous) => {
      for (const file of previous) {
        if (file.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(file.previewUrl)
      }
      return []
    })
  }, [])

  const clearConversation = useCallback(() => {
    activeSessionIdRef.current = null
    setActiveSessionId(null)
    setContextMarker(null)
    setMessages([])
    setPermissions([])
    setSessionDiffs([])
    setRunning(false)
    runningRef.current = false
    pendingAssistantIdRef.current = null
    executionErrorRef.current = null
    planTurnRef.current = false
    setPlanReady(false)
    if (variantTimerRef.current) {
      window.clearTimeout(variantTimerRef.current)
      variantTimerRef.current = null
    }
    modelSwitchRequestRef.current++
    switchingModelRef.current = null
    setSwitchingModel(null)
    renameCancelRef.current = true
    setEditingSessionId(null)
  }, [])

  const startNewChat = useCallback(() => {
    if (runningRef.current && activeSessionIdRef.current) {
      void window.codeon.request('sessions.interrupt', { sessionID: activeSessionIdRef.current }).catch(() => undefined)
    }
    clearConversation()
    setDraft('')
    clearAttachedFiles()
    setSessionSearch('')
    setView('chat')
    setOpenPopover(null)
    setProfileMenuOpen(false)
    setBanner(null)
  }, [clearConversation])

  const switchProject = useCallback(
    async (folder: string) => {
      try {
        if (runningRef.current && activeSessionIdRef.current) {
          await window.codeon
            .request('sessions.interrupt', { sessionID: activeSessionIdRef.current })
            .catch(() => undefined)
        }
        const snapshot = (await window.codeon.request('projects.open', { path: folder })) as Bootstrap
        applySnapshot(snapshot, false)
        setCurrentProject({ path: snapshot.project.path, name: snapshot.project.name })
        clearConversation()
        setDraft('')
        clearAttachedFiles()
        setSessionSearch('')
        setView('chat')
        setOpenPopover(null)
        setProfileMenuOpen(false)
        setBanner(null)
      } catch (error) {
        setBanner(sanitizeError(error))
      }
    },
    [applySnapshot, clearConversation],
  )

  const chooseProject = useCallback(async () => {
    try {
      const folder = await window.codeon.pickFolder()
      if (!folder) return
      await switchProject(folder)
    } catch (error) {
      setBanner(sanitizeError(error))
    }
  }, [switchProject])

  const openProject = useCallback(
    async (folder: string) => {
      if (samePath(currentProject?.path, folder)) {
        setOpenPopover(null)
        return
      }
      await switchProject(folder)
    },
    [currentProject?.path, switchProject],
  )

  const useComputer = useCallback(() => {
    if (currentProject) {
      if (runningRef.current && activeSessionIdRef.current) {
        void window.codeon.request('sessions.interrupt', { sessionID: activeSessionIdRef.current }).catch(() => undefined)
      }
      clearConversation()
      setCurrentProject(null)
      setDraft('')
      clearAttachedFiles()
      setSessionSearch('')
      setView('chat')
      setBanner(null)
    }
    setOpenPopover(null)
    setProfileMenuOpen(false)
  }, [clearConversation, currentProject])

  const openNewProject = useCallback(() => {
    setOpenPopover(null)
    setProfileMenuOpen(false)
    setNewProjectName('')
    setNewProjectParent('')
    setNewProjectTemplate('blank')
    setNewProjectError(null)
    setNewProjectOpen(true)
  }, [])

  const chooseNewProjectParent = useCallback(async () => {
    try {
      const folder = await window.codeon.pickFolder()
      if (folder) setNewProjectParent(folder)
    } catch (error) {
      setNewProjectError(sanitizeError(error))
    }
  }, [])

  const createProject = useCallback(async () => {
    const name = newProjectName.trim()
    if (!name) {
      setNewProjectError('Enter a project folder name.')
      return
    }
    setNewProjectError(null)
    setCreatingProject(true)
    try {
      if (runningRef.current && activeSessionIdRef.current) {
        await window.codeon
          .request('sessions.interrupt', { sessionID: activeSessionIdRef.current })
          .catch(() => undefined)
      }
      const snapshot = (await window.codeon.request('projects.create', {
        name,
        ...(newProjectParent.trim() ? { parent: newProjectParent.trim() } : {}),
        template: newProjectTemplate,
      })) as Bootstrap
      applySnapshot(snapshot, false)
      setCurrentProject({ path: snapshot.project.path, name: snapshot.project.name })
      clearConversation()
      setDraft('')
      clearAttachedFiles()
      setSessionSearch('')
      setView('chat')
      setBanner(null)
      setNewProjectOpen(false)
      setNotice(`Project “${snapshot.project.name}” created.`)
    } catch (error) {
      setNewProjectError(sanitizeError(error))
    } finally {
      setCreatingProject(false)
    }
  }, [applySnapshot, clearConversation, newProjectName, newProjectParent, newProjectTemplate])

  const confirmRemoveProject = useCallback(async () => {
    const target = removeProjectTarget
    if (!target) return
    const wasActive = samePath(currentProject?.path, target.path)
    setRemovingProject(true)
    try {
      if (wasActive && runningRef.current && activeSessionIdRef.current) {
        await window.codeon
          .request('sessions.interrupt', { sessionID: activeSessionIdRef.current })
          .catch(() => undefined)
      }
      const snapshot = (await window.codeon.request('projects.remove', { path: target.path })) as Bootstrap
      if (wasActive) {
        applySnapshot(snapshot, false)
        clearConversation()
        setDraft('')
        clearAttachedFiles()
        setSessionSearch('')
        setView('chat')
        setBanner(null)
      } else {
        setBoot((previous) =>
          previous
            ? {
                ...previous,
                projects: snapshot.projects ?? previous.projects,
                settings: snapshot.settings ?? previous.settings,
              }
            : previous,
        )
      }
      setRemoveProjectTarget(null)
      setNotice(`Removed “${target.name}” from the sidebar. Files stay on disk.`)
    } catch (error) {
      setBanner(sanitizeError(error))
    } finally {
      setRemovingProject(false)
    }
  }, [applySnapshot, clearConversation, currentProject?.path, removeProjectTarget])

  const startRenameSession = useCallback((session: SessionInfo) => {
    renameCancelRef.current = false
    setEditingSessionId(session.id)
    setEditingTitle(session.title || '')
  }, [])

  const cancelRenameSession = useCallback(() => {
    renameCancelRef.current = true
    setEditingSessionId(null)
    setEditingTitle('')
  }, [])

  const commitRenameSession = useCallback(
    async (session: SessionInfo) => {
      const title = editingTitle.trim().replace(/\s+/g, ' ').slice(0, 120)
      setEditingSessionId(null)
      setEditingTitle('')
      if (!title || title === session.title) return
      setSessions((previous) => previous.map((item) => (item.id === session.id ? { ...item, title } : item)))
      try {
        const result = await window.codeon.request('sessions.rename', { sessionID: session.id, title })
        const renamed = result?.session as SessionInfo | undefined
        const finalTitle = renamed?.title ?? title
        setSessions((previous) =>
          previous.map((item) => (item.id === session.id ? { ...item, title: finalTitle } : item)),
        )
      } catch (error) {
        setBanner(sanitizeError(error))
        void refreshSessions()
      }
    },
    [editingTitle, refreshSessions],
  )

  const confirmDeleteChat = useCallback(async () => {
    const target = deleteChatTarget
    if (!target) return
    setDeletingChat(true)
    try {
      if (activeSessionIdRef.current === target.id && runningRef.current) {
        await window.codeon.request('sessions.interrupt', { sessionID: target.id }).catch(() => undefined)
      }
      await window.codeon.request('sessions.delete', { sessionID: target.id })
      setSessions((previous) => previous.filter((item) => item.id !== target.id))
      if (activeSessionIdRef.current === target.id) {
        clearConversation()
        setDraft('')
        clearAttachedFiles()
        setView('chat')
        setBanner(null)
      } else if (editingSessionId === target.id) {
        cancelRenameSession()
      }
      setDeleteChatTarget(null)
      setNotice('Chat deleted.')
    } catch (error) {
      setBanner(sanitizeError(error))
    } finally {
      setDeletingChat(false)
    }
  }, [cancelRenameSession, clearConversation, deleteChatTarget, editingSessionId])

  const loadSession = useCallback(
    async (session: SessionInfo) => {
      if (activeSessionIdRef.current === session.id && view === 'chat') return
      try {
        if (runningRef.current && activeSessionIdRef.current && activeSessionIdRef.current !== session.id) {
          await window.codeon
            .request('sessions.interrupt', { sessionID: activeSessionIdRef.current })
            .catch(() => undefined)
        }
        const result = await window.codeon.request('sessions.messages', { sessionID: session.id })
        if (variantTimerRef.current) {
          window.clearTimeout(variantTimerRef.current)
          variantTimerRef.current = null
        }
        activeSessionIdRef.current = session.id
        setActiveSessionId(session.id)
        setMessages((result.messages ?? []) as UiMessage[])
        setPermissions((result.permissions ?? []) as PermissionRequest[])
        setContextMarker(null)
        modelSwitchRequestRef.current++
        switchingModelRef.current = null
        setSwitchingModel(null)
        const rawLoadedModel = normalizeModelRef(result.session?.model ?? result.receipt?.resolved ?? session.model)
        const loadedModel = resolveModelVariant(rawLoadedModel, boot?.models ?? [])
        if (loadedModel) setSelectedModel(loadedModel)
        renameCancelRef.current = true
        setEditingSessionId(null)
        setOpenPopover(null)
        const directory = String(result.session?.directory ?? session.directory ?? '')
        const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const dirNorm = normalize(directory)
        const dataNorm = normalize(boot?.engine?.dataDir ?? '')
        const internal = !dirNorm || (Boolean(dataNorm) && (dirNorm === dataNorm || dirNorm.startsWith(`${dataNorm}/`)))
        setCurrentProject(internal ? null : { path: directory, name: basename(directory) })
        const busy = Boolean(result.session?.busy)
        setRunning(busy)
        runningRef.current = busy
        pendingAssistantIdRef.current = null
        planTurnRef.current = false
        setPlanReady(false)
        setView('chat')
        setProfileMenuOpen(false)
        setBanner(null)
        void refreshDiffs(session.id)
      } catch (error) {
        setBanner(sanitizeError(error))
      }
    },
    [boot?.engine?.dataDir, boot?.models, refreshDiffs, view],
  )

  const ensureSession = useCallback(
    async (mode: ApprovalMode): Promise<string | null> => {
      if (!boot || !selectedModel || boot.models.length === 0) {
        if (boot && boot.models.length > 0) {
          setOpenPopover('model')
          setNotice('Choose a model to continue.')
        } else {
          setNotice('Add a model in Models to continue.')
        }
        return null
      }
      let sessionID = activeSessionIdRef.current
      if (!sessionID) {
        const directory = currentProject?.path ?? boot.engine.workspaceDir ?? boot.location
        const created = await window.codeon.request('sessions.create', {
          directory,
          model: selectedModel,
          approvalMode: mode,
        })
        sessionID = created.session.id as string
        activeSessionIdRef.current = sessionID
        setActiveSessionId(sessionID)
        void refreshSessions()
      } else {
        const switched = await window.codeon.request('sessions.setModel', { sessionID, model: selectedModel })
        const confirmed = normalizeModelRef(switched?.model)
        if (confirmed) setSelectedModel(confirmed)
      }
      return sessionID
    },
    [boot, currentProject?.path, refreshSessions, selectedModel],
  )

  const failTurn = useCallback((error: unknown) => {
    const message = sanitizeError(error)
    setRunning(false)
    runningRef.current = false
    planTurnRef.current = false
    const pendingIdNow = pendingAssistantIdRef.current
    pendingAssistantIdRef.current = null
    setMessages((previous) => {
      if (pendingIdNow) {
        return previous.map((item) =>
          item.id === pendingIdNow
            ? {
                ...item,
                status: 'error',
                writing: false,
                tools: settleTools(item.tools, 'error', message),
                error: message,
              }
            : item,
        )
      }
      const lastAssistant = [...previous].reverse().find((item) => item.role === 'assistant')
      if (lastAssistant) {
        return previous.map((item) =>
          item.id === lastAssistant.id
            ? {
                ...item,
                status: 'error',
                writing: false,
                tools: settleTools(item.tools, 'error', message),
                error: item.error ?? message,
              }
            : item,
        )
      }
      return [
        ...previous,
        {
          id: `error-${Date.now()}`,
          role: 'assistant',
          text: '',
          reasoning: '',
          tools: [],
          createdAt: Date.now(),
          status: 'error',
          error: message,
        },
      ]
    })
    setBanner(message)
  }, [])

  const submitPrompt = useCallback(
    async (
      rawText: string,
      options?: { mode?: ApprovalMode; files?: AttachedFile[]; clearDraft?: boolean; visibleText?: string },
    ) => {
      const text = rawText.trim()
      const useFiles = options?.files ?? attachedFiles
      if ((!text && useFiles.length === 0) || runningRef.current || !boot) return
      if (!selectedModel || boot.models.length === 0) {
        if (boot.models.length > 0) {
          setOpenPopover('model')
          setNotice('Choose a model to continue.')
        } else {
          setNotice('Add a model in Models to continue.')
        }
        return
      }
      const effectiveMode = options?.mode ?? approvalMode
      planTurnRef.current = effectiveMode === 'plan'
      setPlanReady(false)
      const localUserFiles = useFiles.map((file) => ({
        name: file.name,
        ...(file.mime ? { mime: file.mime } : {}),
        ...(file.previewUrl ? { previewUrl: file.previewUrl } : {}),
      }))
      const localUserId = `local-user-${Date.now()}`
      const pendingId = `pending-assistant-${Date.now()}`
      pendingAssistantIdRef.current = pendingId
      setMessages((previous) => [
        ...previous,
        {
          id: localUserId,
          role: 'user',
          text: options?.visibleText?.trim() || text,
          reasoning: '',
          tools: [],
          ...(localUserFiles.length > 0 ? { files: localUserFiles } : {}),
          createdAt: Date.now(),
          status: 'done',
        },
        {
          id: pendingId,
          role: 'assistant',
          text: '',
          reasoning: '',
          tools: [],
          createdAt: Date.now(),
          status: 'streaming',
        },
      ])
      const files = useFiles.map((file) => ({ path: file.path, name: file.name }))
      if (options?.clearDraft ?? true) {
        setDraft('')
        setAttachedFiles([])
      }
      setPermissions([])
      setSessionDiffs([])
      setRunning(true)
      runningRef.current = true
      setBanner(null)
      try {
        let sessionID = activeSessionIdRef.current
        if (!sessionID) {
          const created = await window.codeon.request('sessions.create', {
            directory: currentProject?.path ?? boot.engine.workspaceDir ?? boot.location,
            model: selectedModel,
            approvalMode: effectiveMode,
          })
          sessionID = created.session.id as string
          activeSessionIdRef.current = sessionID
          setActiveSessionId(sessionID)
          void refreshSessions()
        } else {
          // Re-apply the visible approval mode on every send: old sessions can still carry the
          // previous auto ruleset (shell/edit only), so full access would otherwise stay gated.
          await window.codeon.request('sessions.setApprovalMode', { sessionID, mode: effectiveMode })
        }
        await window.codeon.request('sessions.prompt', {
          sessionID,
          text,
          model: selectedModel,
          ...(files.length > 0 ? { files } : {}),
        })
        // The prompt RPC returns after enqueue; session events finalize the turn.
      } catch (error) {
        failTurn(error)
      }
    },
    [approvalMode, attachedFiles, boot, currentProject?.path, failTurn, refreshSessions, selectedModel],
  )

  const stopTask = useCallback(async () => {
    const sessionID = activeSessionIdRef.current
    if (!sessionID) return
    try {
      await window.codeon.request('sessions.interrupt', { sessionID })
    } catch (error) {
      setBanner(sanitizeError(error))
    }
  }, [])

  const replyPermission = useCallback(
    async (request: PermissionRequest, decision: 'once' | 'always' | 'reject') => {
      setPermissions((previous) => previous.filter((item) => item.id !== request.id))
      try {
        await window.codeon.request('permissions.reply', {
          sessionID: request.sessionID,
          requestID: request.id,
          decision,
        })
      } catch (error) {
        setBanner(sanitizeError(error))
        setPermissions((previous) =>
          previous.some((item) => item.id === request.id) ? previous : [...previous, request],
        )
      }
    },
    [],
  )

  const selectModel = useCallback(async (model: ModelInfo) => {
    const variant =
      model.variants.length > 0
        ? model.defaultVariant && model.variants.includes(model.defaultVariant)
          ? model.defaultVariant
          : model.variants[0]
        : undefined
    const next: ModelRef = variant
      ? { providerID: model.providerID, id: model.id, variant }
      : { providerID: model.providerID, id: model.id }
    if (variantTimerRef.current) {
      window.clearTimeout(variantTimerRef.current)
      variantTimerRef.current = null
    }
    setBanner(null)
    const requestId = ++modelSwitchRequestRef.current
    switchingModelRef.current = next
    setSwitchingModel(next)
    try {
      const sessionID = activeSessionIdRef.current
      const result = sessionID
        ? await window.codeon.request('sessions.setModel', { sessionID, model: next })
        : await window.codeon.request('model.select', { model: next })
      if (requestId !== modelSwitchRequestRef.current) return
      const confirmed = normalizeModelRef(result?.model) ?? next
      switchingModelRef.current = null
      setSelectedModel(confirmed)
      setSwitchingModel(null)
      setNotice(`Switched to ${model.name}.`)
    } catch (error) {
      if (requestId !== modelSwitchRequestRef.current) return
      switchingModelRef.current = null
      setSwitchingModel(null)
      setBanner(sanitizeError(error))
    }
  }, [])

  const selectVariant = useCallback(
    (variant: string) => {
      if (!selectedModel) return
      const next: ModelRef = { ...selectedModel, variant }
      const requestId = ++modelSwitchRequestRef.current
      switchingModelRef.current = next
      setSwitchingModel(next)
      setBanner(null)
      if (variantTimerRef.current) window.clearTimeout(variantTimerRef.current)
      variantTimerRef.current = window.setTimeout(() => {
        variantTimerRef.current = null
        void (async () => {
          try {
            const sessionID = activeSessionIdRef.current
            const result = sessionID
              ? await window.codeon.request('sessions.setModel', { sessionID, model: next })
              : await window.codeon.request('model.select', { model: next })
            if (requestId !== modelSwitchRequestRef.current) return
            const confirmed = normalizeModelRef(result?.model) ?? next
            setSelectedModel(confirmed)
            setNotice(`Reasoning set to ${variantLabel(confirmed.variant ?? variant)}.`)
          } catch (error) {
            if (requestId !== modelSwitchRequestRef.current) return
            setBanner(sanitizeError(error))
          } finally {
            if (requestId === modelSwitchRequestRef.current) {
              switchingModelRef.current = null
              setSwitchingModel(null)
            }
          }
        })()
      }, 180)
    },
    [selectedModel],
  )

  const selectApprovalMode = useCallback(async (mode: ApprovalMode) => {
    setApprovalMode(mode)
    setPlanReady(false)
    planTurnRef.current = mode === 'plan' && runningRef.current
    setOpenPopover(null)
    try {
      await window.codeon.request('settings.update', { approvalMode: mode })
      const sessionID = activeSessionIdRef.current
      if (sessionID) {
        await window.codeon.request('sessions.setApprovalMode', { sessionID, mode })
      }
    } catch (error) {
      setBanner(sanitizeError(error))
    }
  }, [])

  const approvePlan = useCallback(async () => {
    if (runningRef.current) return
    setPlanReady(false)
    planTurnRef.current = false
    await selectApprovalMode('ask')
    setNotice('Build mode on. Building the implemented plan.')
    await submitPrompt('Build the implemented plan.', { mode: 'ask', clearDraft: true })
  }, [selectApprovalMode, submitPrompt])

  const runEngineCommand = useCallback(
    async (name: string, args: string, displayText: string) => {
      if (!boot || runningRef.current) return
      if (!selectedModel || boot.models.length === 0) {
        if (boot.models.length > 0) {
          setOpenPopover('model')
          setNotice('Choose a model to continue.')
        } else {
          setNotice('Add a model in Models to continue.')
        }
        return
      }
      planTurnRef.current = false
      setPlanReady(false)
      let sessionID: string
      try {
        const ensured = await ensureSession(approvalMode)
        if (!ensured) return
        sessionID = ensured
      } catch (error) {
        setBanner(sanitizeError(error))
        return
      }
      const localUserId = `local-user-${Date.now()}`
      const pendingId = `pending-assistant-${Date.now()}`
      pendingAssistantIdRef.current = pendingId
      setDraft('')
      setPermissions([])
      setSessionDiffs([])
      setBanner(null)
      setMessages((previous) => [
        ...previous,
        {
          id: localUserId,
          role: 'user',
          text: displayText,
          reasoning: '',
          tools: [],
          createdAt: Date.now(),
          status: 'done',
        },
        {
          id: pendingId,
          role: 'assistant',
          text: '',
          reasoning: '',
          tools: [],
          createdAt: Date.now(),
          status: 'streaming',
        },
      ])
      setRunning(true)
      runningRef.current = true
      try {
        await window.codeon.request('sessions.command', { sessionID, name, text: args })
      } catch (error) {
        failTurn(error)
      }
    },
    [approvalMode, boot, ensureSession, failTurn, selectedModel],
  )

  const executeSlashCommand = useCallback(
    async (name: string, args = '', displayText?: string) => {
      const command = name.trim().replace(/^\//, '').toLowerCase()
      const text = args.trim()
      if (!command) return
      if (command === 'plan') {
        await selectApprovalMode('plan')
        setOpenPopover(null)
        if (text) {
          await submitPrompt(text, { mode: 'plan', clearDraft: true })
        } else {
          setDraft('')
          setNotice('Plan mode on. Describe what you want to plan.')
        }
        return
      }
      if (command === 'build' || command === 'ask') {
        await selectApprovalMode('ask')
        setOpenPopover(null)
        if (text) {
          await submitPrompt(text, { mode: 'ask', clearDraft: true })
        } else {
          setDraft('')
          setNotice(
            command === 'ask'
              ? 'Ask-first mode on. Codeon will ask before edits and commands.'
              : 'Build mode on. Codeon will ask before edits and commands.',
          )
        }
        return
      }
      if (command === 'auto') {
        await selectApprovalMode('auto')
        setDraft('')
        setOpenPopover(null)
        setNotice('Auto-approve on. Codeon can edit files and run commands without asking.')
        return
      }
      if (command === 'model') {
        setDraft('')
        if (!text) {
          if (!boot || boot.models.length === 0) {
            setNotice('Add a model in Models first.')
          } else {
            setOpenPopover('model')
          }
          return
        }
        const query = text.toLowerCase()
        const models = boot?.models ?? []
        const exact = models.find((model) => model.name.toLowerCase() === query || model.id.toLowerCase() === query)
        const match =
          exact ??
          models.find((model) => `${model.name} ${model.id} ${model.providerName}`.toLowerCase().includes(query))
        if (match) {
          await selectModel(match)
          setNotice(`Model set to ${match.name}.`)
        } else {
          setNotice(`No model matches “${text}”.`)
        }
        return
      }
      if (command === 'new' || command === 'clear') {
        startNewChat()
        setNotice(command === 'new' ? 'Started a new chat.' : 'Chat cleared.')
        return
      }
      if (command === 'compact') {
        if (runningRef.current) {
          setNotice('Wait for the current task to finish before compacting.')
          return
        }
        setDraft('')
        const sessionID = activeSessionIdRef.current
        if (!sessionID) {
          setNotice('Nothing to compact yet. Start a chat first.')
          return
        }
        setNotice('Compacting conversation…')
        try {
          await window.codeon.request('sessions.compact', { sessionID })
        } catch (error) {
          setNotice(null)
          setBanner(sanitizeError(error))
        }
        return
      }
      if (command === 'settings') {
        setDraft('')
        openSettings('general')
        return
      }
      if (command === 'models' || command === 'providers') {
        setDraft('')
        openSettings('models')
        return
      }
      if (command === 'help') {
        setDraft('/')
        setOpenPopover(null)
        window.requestAnimationFrame(() => textareaRef.current?.focus())
        return
      }
      const engineCommand = (boot?.commands ?? []).find((item) => item.name.toLowerCase() === command)
      if (engineCommand) {
        await runEngineCommand(engineCommand.name, text, displayText ?? `/${command}${text ? ` ${text}` : ''}`)
        return
      }
      setDraft('')
      setNotice(`Unknown command: /${command}. Type / for a list of commands.`)
    },
    [boot, openSettings, runEngineCommand, selectApprovalMode, selectModel, startNewChat, submitPrompt],
  )

  const handleSend = useCallback(() => {
    const text = draft.trim()
    if (runningRef.current) return
    if (!text && attachedFiles.length === 0) return
    if (text === '/' && attachedFiles.length === 0) return
    const parsed = text ? parseSlashCommand(text) : null
    if (parsed) {
      void executeSlashCommand(parsed.name, parsed.args, text)
      return
    }
    void submitPrompt(text, { clearDraft: true })
  }, [attachedFiles.length, draft, executeSlashCommand, submitPrompt])

  const handleRunSlash = useCallback(
    (name: string) => {
      void executeSlashCommand(name, '', `/${name}`)
    },
    [executeSlashCommand],
  )

  const mergeAttachedFiles = useCallback((incoming: AttachedFile[]) => {
    if (incoming.length === 0) return
    setAttachedFiles((previous) => {
      const seen = new Set(previous.map((file) => file.path))
      const next = [...previous]
      for (const file of incoming) {
        if (seen.has(file.path)) continue
        seen.add(file.path)
        next.push(file)
      }
      return next
    })
  }, [])

  const addAttachmentFiles = useCallback(
    async (input: File[]) => {
      if (input.length === 0 || runningRef.current) return
      const accepted: AttachedFile[] = []
      for (const file of input) {
        const name =
          file.name?.trim() || (file.type?.startsWith('image/') ? 'pasted-image' : 'attached-file')
        if (file.size > MAX_ATTACHMENT_BYTES) {
          setBanner(`"${name}" is larger than 20 MB and was not attached.`)
          continue
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const saved = await window.codeon.saveAttachment({ name, mime: file.type || '', bytes })
          const mime = saved.mime || file.type || undefined
          const previewUrl = mime?.startsWith('image/') ? URL.createObjectURL(file) : undefined
          accepted.push({
            path: saved.path,
            name: saved.name,
            ...(mime ? { mime } : {}),
            size: saved.size,
            ...(previewUrl ? { previewUrl } : {}),
          })
        } catch (error) {
          setBanner(sanitizeError(error))
        }
      }
      mergeAttachedFiles(accepted)
    },
    [mergeAttachedFiles],
  )

  const attachFiles = useCallback(async () => {
    try {
      const files = await window.codeon.pickFiles()
      if (!files.length) return
      const inspected = await window.codeon.inspectAttachments(files)
      const accepted: AttachedFile[] = []
      for (const item of inspected) {
        if (item.size > MAX_ATTACHMENT_BYTES) {
          setBanner(`"${item.name}" is larger than 20 MB and was not attached.`)
          continue
        }
        accepted.push({
          path: item.path,
          name: item.name,
          ...(item.mime ? { mime: item.mime } : {}),
          size: item.size,
          ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
        })
      }
      mergeAttachedFiles(accepted)
    } catch (error) {
      setBanner(sanitizeError(error))
    }
  }, [mergeAttachedFiles])

  const removeFile = useCallback((path: string) => {
    setAttachedFiles((previous) => {
      const removed = previous.find((file) => file.path === path)
      if (removed?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(removed.previewUrl)
      return previous.filter((file) => file.path !== path)
    })
  }, [])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (view === 'settings' || settingsPresence.mounted || !boot || runningRef.current) return
      const clipboard = event.clipboardData
      if (!clipboard) return
      const files = Array.from(clipboard.files ?? [])
      if (files.length === 0) {
        for (const item of Array.from(clipboard.items ?? [])) {
          if (item.kind !== 'file') continue
          const file = item.getAsFile()
          if (file) files.push(file)
        }
      }
      if (files.length === 0) return
      event.preventDefault()
      void addAttachmentFiles(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addAttachmentFiles, boot, settingsPresence.mounted, view])

  useEffect(() => {
    if (view === 'settings' || !boot) {
      setDragActive(false)
      return
    }
    let depth = 0
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event) || runningRef.current) return
      depth += 1
      setDragActive(true)
    }
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event) || runningRef.current) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    }
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragActive(false)
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event) || runningRef.current) return
      event.preventDefault()
      depth = 0
      setDragActive(false)
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (files.length > 0) void addAttachmentFiles(files)
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [addAttachmentFiles, boot, view])

  useEffect(() => {
    const unsubscribe = window.codeon.onMenuAction((action) => {
      if (action === 'new-chat') startNewChat()
      else if (action === 'open-project') void chooseProject()
      else if (action === 'settings') openSettings('general')
    })
    return unsubscribe
  }, [chooseProject, openSettings, startNewChat])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4200)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const wasRunning = prevRunningRef.current
    prevRunningRef.current = running
    if (!wasRunning || running) return
    if (!planTurnRef.current) return
    planTurnRef.current = false
    if (approvalMode !== 'plan') return
    const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
    if (lastAssistant && lastAssistant.status === 'done' && lastAssistant.text.trim()) setPlanReady(true)
  }, [approvalMode, messages, running])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (view === 'settings' || settingsPresence.mounted) {
        if (event.key === 'Escape') {
          setOpenPopover(null)
          setProfileMenuOpen(false)
        }
        return
      }
      if (mod && !event.shiftKey && key === 'n') {
        event.preventDefault()
        startNewChat()
      } else if (mod && event.key === ',') {
        event.preventDefault()
        openSettings('general')
      } else if (mod && key === 'o') {
        event.preventDefault()
        void chooseProject()
      } else if (mod && key === 'b') {
        event.preventDefault()
        setSidebarCollapsed((value) => !value)
      } else if (mod && event.shiftKey && key === 'g') {
        event.preventDefault()
        setView('review')
      } else if (mod && key === 'k') {
        event.preventDefault()
        textareaRef.current?.focus()
      } else if (event.key === 'Escape') {
        setOpenPopover(null)
        setProfileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [chooseProject, openSettings, settingsPresence.mounted, startNewChat, view])

  useEffect(() => {
    if (!deleteChatTarget && !removeProjectTarget && !newProjectOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || deletingChat || removingProject || creatingProject) return
      event.stopPropagation()
      setDeleteChatTarget(null)
      setRemoveProjectTarget(null)
      setNewProjectOpen(false)
      setNewProjectError(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [creatingProject, deleteChatTarget, deletingChat, newProjectOpen, removeProjectTarget, removingProject])

  // Every chat is listed, like Freebuff: opening one switches the project context.
  const visibleSessions = sessions

  const selectedModelInfo = useMemo(() => {
    if (!boot || !selectedModel) return null
    return (
      boot.models.find(
        (model) => model.providerID === selectedModel.providerID && model.id === selectedModel.id,
      ) ?? null
    )
  }, [boot, selectedModel])

  const modelControl = useMemo(() => {
    const derived = boot
      ? deriveModelControl(boot, selectedModel)
      : deriveModelControl(
          {
            models: [],
            providers: [],
            integrations: [],
            catalogStatus: 'loading',
            catalogError: null,
            selectionStatus: 'none',
          },
          null,
        )
    if (
      refreshingCatalog &&
      (derived.phase === 'empty' || derived.phase === 'connected-no-models' || derived.phase === 'error')
    ) {
      return { ...derived, phase: 'loading' as const }
    }
    return derived
  }, [boot, refreshingCatalog, selectedModel])

  const switchingTo = useMemo<ModelInfo | null>(() => {
    if (!boot || !switchingModel) return null
    const info = boot.models.find(
      (model) => model.providerID === switchingModel.providerID && model.id === switchingModel.id,
    )
    if (info) return info
    return {
      providerID: switchingModel.providerID,
      id: switchingModel.id,
      name: sanitizeLabel(switchingModel.id),
      providerName: switchingModel.providerID,
      variants: [],
      defaultVariant: null,
      context: null,
      output: null,
      reasoning: false,
      isLocal: switchingModel.providerID === 'custom-codeon-local',
      quantization: null,
      lowQuality: false,
      status: 'active',
    }
  }, [boot, switchingModel])

  const pendingVariant = useMemo<string | null>(() => {
    if (!switchingModel || !selectedModel) return null
    if (switchingModel.providerID !== selectedModel.providerID || switchingModel.id !== selectedModel.id) {
      return null
    }
    return switchingModel.variant ?? null
  }, [selectedModel, switchingModel])

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? null,
    [activeSessionId, sessions],
  )
  const chatTitle =
    activeSession?.title?.trim() ||
    messages
      .find((message) => message.role === 'user')
      ?.text.trim()
      .slice(0, 64) ||
    currentProject?.name ||
    'New chat'
  const modKey = shortcutModifier()

  const activeView: View = view === 'settings' ? settingsReturnView : view
  const profileMenuPresence = usePresence(profileMenuOpen, 160)
  const bannerPresence = usePresence(Boolean(banner), 180)
  const shownBanner = useRetained(banner)
  const noticePresence = usePresence(Boolean(notice), 180)
  const shownNotice = useRetained(notice)
  const newProjectPresence = usePresence(newProjectOpen, 180)
  const deleteChatPresence = usePresence(Boolean(deleteChatTarget), 180)
  const deleteChat = useRetained(deleteChatTarget)
  const removeProjectPresence = usePresence(Boolean(removeProjectTarget), 180)
  const removeProject = useRetained(removeProjectTarget)
  const planApprovalPresence = usePresence(approvalMode === 'plan' && planReady && !running, 180)
  const sessionChangesPresence = usePresence(sessionDiffs.length > 0 && !running, 180)
  const shownSessionDiffs = useRetained(sessionDiffs.length > 0 ? sessionDiffs : null) ?? []
  const lowQualityPresence = usePresence(Boolean(selectedModelInfo?.lowQuality), 180)
  const lowQualityInfo = useRetained(selectedModelInfo?.lowQuality ? selectedModelInfo : null)

  if (loading) return <BootScreen />
  if (!boot) {
    return <ErrorScreen message={bootError ?? 'The engine did not respond.'} onRetry={() => void loadBootstrap()} />
  }

  const projects = boot.projects ?? []
  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-lockup">
            <CodeonMark size={26} alt="Codeon" />
            {!sidebarCollapsed ? <span className="brand-name">Codeon</span> : null}
          </div>
          <div className="sidebar-brand-actions">
            {!sidebarCollapsed ? (
              <button
                className="icon-btn sidebar-top-icon"
                type="button"
                onClick={() => window.requestAnimationFrame(() => sessionSearchInputRef.current?.focus())}
                title="Search chats"
                aria-label="Search chats"
              >
                <Search size={15} />
              </button>
            ) : null}
            <button
              className="icon-btn sidebar-toggle"
              type="button"
              onClick={() => setSidebarCollapsed((value) => !value)}
              title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>
        </div>

        <button
          className="new-chat-btn"
          type="button"
          onClick={startNewChat}
          title="New Chat (Ctrl+N)"
        >
          <Plus size={16} />
          {!sidebarCollapsed ? <span>New Chat</span> : null}
        </button>

        <nav className="sidebar-nav" aria-label="Main">
          <SidebarButton
            icon={<GitCompare size={16} />}
            label="Code Review"
            active={view === 'review'}
            collapsed={sidebarCollapsed}
            onClick={() => setView('review')}
            title="Code Review (Ctrl+Shift+G)"
          />
          <SidebarButton
            icon={<Activity size={16} />}
            label="Background jobs"
            active={view === 'jobs'}
            collapsed={sidebarCollapsed}
            onClick={() => setView('jobs')}
            title="Background jobs"
          />
          <SidebarButton
            icon={<SettingsIcon size={16} />}
            label="Settings"
            active={view === 'settings'}
            collapsed={sidebarCollapsed}
            onClick={() => openSettings('general')}
            title="Settings (Ctrl+,)"
          />
        </nav>

        {!sidebarCollapsed ? (
          <>
            <div className="side-section side-projects">
              <div className="side-section-head">
                <span>Projects</span>
                <div className="side-head-actions">
                  <button
                    className="icon-btn tiny"
                    type="button"
                    onClick={openNewProject}
                    title="New project"
                    aria-label="New project"
                  >
                    <FolderPlus size={14} />
                  </button>
                  <button
                    className="icon-btn tiny"
                    type="button"
                    onClick={() => void chooseProject()}
                    title="Open folder"
                    aria-label="Open project folder"
                  >
                    <FolderOpen size={14} />
                  </button>
                </div>
              </div>
              <div className="project-list">
                <button
                  className={`project-item ${!currentProject ? 'active' : ''}`}
                  type="button"
                  onClick={useComputer}
                  title="Work on this computer without a project folder"
                >
                  <Monitor size={14} />
                  <span className="project-item-name">This computer</span>
                </button>
                {projects.map((project) => {
                  const active = samePath(currentProject?.path, project.path)
                  return (
                    <div key={project.path} className={`project-row ${active ? 'active' : ''}`}>
                      <button
                        className={`project-item ${active ? 'active' : ''}`}
                        type="button"
                        onClick={() => void openProject(project.path)}
                        title={project.path}
                      >
                        <Folder size={14} />
                        <span className="project-item-name">{project.name}</span>
                      </button>
                      <button
                        className="row-action project-remove"
                        type="button"
                        onClick={() => setRemoveProjectTarget(project)}
                        title="Remove from sidebar"
                        aria-label={`Remove ${project.name} from sidebar`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
              {projects.length === 0 ? (
                <div className="side-empty">No project folders yet. Create one or open an existing folder.</div>
              ) : null}
            </div>

            <div className="side-section side-recent">
              <div className="side-section-head">
                <span>Chats</span>
                <span className="side-section-scope" title={currentProject?.path ?? 'This computer'}>
                  {currentProject?.name ?? 'This computer'}
                </span>
              </div>
              <div className="side-search">
                <Search size={13} />
                <input
                  ref={sessionSearchInputRef}
                  type="text"
                  value={sessionSearch}
                  onChange={(event) => setSessionSearch(event.target.value)}
                  placeholder="Search chats"
                  aria-label="Search chats"
                />
                {sessionSearch ? (
                  <button
                    className="side-search-clear"
                    type="button"
                    onClick={() => setSessionSearch('')}
                    aria-label="Clear search"
                  >
                    <X size={12} />
                  </button>
                ) : null}
              </div>
              <div className="session-list">
                {visibleSessions.length === 0 ? (
                  <div className="side-empty">
                    {sessionSearch
                      ? 'No matching chats'
                      : currentProject
                        ? `No chats in ${currentProject.name} yet`
                        : 'No chats yet'}
                  </div>
                ) : (
                  visibleSessions.map((session) => {
                    const active = activeSessionId === session.id
                    const editing = editingSessionId === session.id
                    const label = session.title || 'New chat'
                    return (
                      <div
                        key={session.id}
                        className={`session-row ${active ? 'active' : ''} ${editing ? 'editing' : ''}`}
                      >
                        {editing ? (
                          <input
                            className="session-rename-input"
                            value={editingTitle}
                            autoFocus
                            aria-label="Chat title"
                            onChange={(event) => setEditingTitle(event.target.value)}
                            onFocus={(event) => event.currentTarget.select()}
                            onBlur={() => {
                              if (renameCancelRef.current) {
                                renameCancelRef.current = false
                                return
                              }
                              void commitRenameSession(session)
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                renameCancelRef.current = true
                                void commitRenameSession(session)
                              } else if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                cancelRenameSession()
                              }
                            }}
                          />
                        ) : (
                          <>
                            <button
                              className={`session-item ${active ? 'active' : ''}`}
                              type="button"
                              onClick={() => void loadSession(session)}
                              onDoubleClick={() => startRenameSession(session)}
                              title={label}
                            >
                              <span className="session-item-title">{label}</span>
                              <span className="session-item-meta">
                                {session.busy ? <span className="busy-dot" aria-label="Running" /> : null}
                                {formatRelativeTime(session.updatedAt)}
                              </span>
                            </button>
                            <div className="session-actions">
                              <button
                                className="row-action"
                                type="button"
                                title="Rename chat"
                                aria-label={`Rename ${label}`}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  startRenameSession(session)
                                }}
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                className="row-action danger"
                                type="button"
                                title="Delete chat"
                                aria-label={`Delete ${label}`}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  setDeleteChatTarget(session)
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </>
        ) : null}

        <button
          className={`sidebar-profile ${profileMenuOpen ? 'open' : ''}`}
          type="button"
          onClick={() => setProfileMenuOpen((value) => !value)}
          title={boot.engine.connected ? 'Account and app menu' : 'Engine starting…'}
          aria-haspopup="menu"
          aria-expanded={profileMenuOpen}
        >
          <span className="profile-avatar">
            <CodeonMark size={18} alt="" />
          </span>
          {!sidebarCollapsed ? (
            <>
              <span className="profile-text">
                <span className="profile-name">Local</span>
                <span className="profile-sub">
                  <span className={`status-dot ${boot.engine.connected ? 'online' : ''}`} />
                  {boot.engine.connected ? 'Connected' : 'Connecting…'}
                </span>
              </span>
              <ChevronDown size={14} className={`profile-chevron ${profileMenuOpen ? 'rotated' : ''}`} />
            </>
          ) : null}
        </button>
      </aside>

      {profileMenuPresence.mounted ? (
        <>
          <div
            className={`profile-menu-backdrop ${profileMenuPresence.closing ? 'is-closing' : ''}`}
            onClick={() => setProfileMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`profile-menu ${profileMenuPresence.closing ? 'is-closing' : ''}`}
            role="menu"
            aria-label="App menu"
          >
            <div className="profile-menu-head">
              <span className="profile-menu-avatar">
                <CodeonMark size={18} alt="" />
              </span>
              <div className="profile-menu-account">
                <div className="profile-menu-name">Local</div>
                <div className="profile-menu-status">
                  <span className={`status-dot ${boot.engine.connected ? 'online' : ''}`} />
                  {boot.engine.connected ? 'Connected' : 'Connecting…'}
                </div>
              </div>
            </div>
            <div className="profile-menu-sep" />
            <button
              className="profile-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false)
                openSettings('general')
              }}
            >
              <SettingsIcon size={15} />
              <span>Settings</span>
              <kbd>{modKey}+,</kbd>
            </button>
            <button
              className="profile-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false)
                openSettings('local-models')
              }}
            >
              <HardDrive size={15} />
              <span>Local Models</span>
            </button>
            <button
              className="profile-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false)
                openSettings('models')
              }}
            >
              <Cpu size={15} />
              <span>Models</span>
            </button>
            <div className="profile-menu-sep" />
            <button
              className="profile-menu-item danger"
              type="button"
              role="menuitem"
              onClick={() => {
                setProfileMenuOpen(false)
                void window.codeon.quit()
              }}
            >
              <LogOut size={15} />
              <span>Exit</span>
            </button>
          </div>
        </>
      ) : null}

      <main className="main">
        {bannerPresence.mounted && shownBanner ? (
          <div className={`banner ${bannerPresence.closing ? 'is-closing' : ''}`} role="alert">
            <CircleAlert size={15} />
            <span>{shownBanner}</span>
            <button
              className="icon-btn banner-close"
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        ) : null}

        {noticePresence.mounted && shownNotice ? (
          <div className={`notice-toast ${noticePresence.closing ? 'is-closing' : ''}`} role="status">
            {shownNotice}
          </div>
        ) : null}

        <div
          className="main-view"
          inert={view === 'settings' || settingsPresence.mounted ? true : undefined}
          aria-hidden={view === 'settings' || settingsPresence.mounted ? true : undefined}
        >
          {activeView === 'chat' ? (
            <div className="chat-view">
              <div className="chat-topbar">
              <div className="chat-topbar-left">
                <span className="chat-topbar-title" title={chatTitle}>
                  {chatTitle}
                </span>
              </div>
              <div className="chat-topbar-right">
                <button
                  className="topbar-action"
                  type="button"
                  onClick={() => setView('review')}
                  title="Open Code Review"
                >
                  <GitCompare size={14} />
                  <span>Changes</span>
                  {sessionDiffs.length > 0 ? <span className="topbar-count">{sessionDiffs.length}</span> : null}
                </button>
                <button
                  className="icon-btn topbar-icon"
                  type="button"
                  onClick={() => setSidebarCollapsed((value) => !value)}
                  title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
                  aria-label="Toggle sidebar"
                >
                  {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                </button>
              </div>
            </div>

            <div className="chat-scroll">
              <div className="chat-inner">
                {messages.length === 0 ? (
                  <EmptyState />
                ) : (
                  messages.map((message, index) => {
                    const previousModel = [...messages.slice(0, index)]
                      .reverse()
                      .find((item) => item.role === 'assistant' && item.model)?.model
                    const showModelDivider = Boolean(
                      message.role === 'assistant' && message.model && previousModel && previousModel !== message.model,
                    )
                    const markerAfter = Boolean(
                      contextMarker &&
                        contextMarker.sessionID === activeSessionId &&
                        contextMarker.afterMessageId === message.id,
                    )
                    const dividerLabel = modelLabelFor(
                      markerAfter ? `${contextMarker!.model.providerID}/${contextMarker!.model.id}` : message.model,
                      boot.models,
                    )
                    const divider = (
                      <div className="context-reset-divider" role="status">
                        <span>Clean context for {dividerLabel ?? 'the new model'}. Earlier messages stay visible.</span>
                      </div>
                    )
                    return (
                      <Fragment key={message.id}>
                        {showModelDivider ? divider : null}
                        {message.role === 'user' ? (
                          <div className="msg-row user">
                            <div className="user-bubble">
                              {message.files && message.files.length > 0 ? (
                                <div className="user-files">
                                  {message.files.map((file, fileIndex) => {
                                    const kind = attachmentKind(file.name, file.mime)
                                    return (
                                      <div className="user-file" key={`${file.name}-${fileIndex}`}>
                                        {kind === 'image' && file.previewUrl ? (
                                          <img className="user-file-image" src={file.previewUrl} alt={file.name} />
                                        ) : (
                                          <span className="user-file-icon">
                                            {kind === 'video' ? (
                                              <Film size={14} />
                                            ) : kind === 'audio' ? (
                                              <Music size={14} />
                                            ) : (
                                              <FileText size={14} />
                                            )}
                                          </span>
                                        )}
                                        <span className="user-file-name">{file.name}</span>
                                      </div>
                                    )
                                  })}
                                </div>
                              ) : null}
                              {message.text ? <span>{message.text}</span> : null}
                            </div>
                          </div>
                        ) : (
                          <AssistantMessage
                            message={message}
                            modelLabel={modelLabelFor(message.model, boot.models)}
                            isLast={index === messages.length - 1}
                            turnRunning={running}
                          />
                        )}
                        {markerAfter && !showModelDivider ? divider : null}
                      </Fragment>
                    )
                  })
                )}

                {permissions.map((request) => (
                  <PermissionCard
                    key={request.id}
                    request={request}
                    onReply={(decision) => replyPermission(request, decision)}
                  />
                ))}

                {planApprovalPresence.mounted ? (
                  <PlanApprovalCard
                    closing={planApprovalPresence.closing}
                    onApprove={() => void approvePlan()}
                    onDismiss={() => {
                      setPlanReady(false)
                      planTurnRef.current = false
                    }}
                  />
                ) : null}

                {sessionChangesPresence.mounted && shownSessionDiffs.length > 0 ? (
                  <SessionChanges
                    diffs={shownSessionDiffs}
                    closing={sessionChangesPresence.closing}
                    onOpenReview={() => setView('review')}
                  />
                ) : null}

                <div ref={messagesEndRef} />
              </div>
            </div>

            {lowQualityPresence.mounted && lowQualityInfo ? (
              <div className={`local-quality-warning ${lowQualityPresence.closing ? 'is-closing' : ''}`} role="status">
                <CircleAlert size={15} />
                <span>
                  This local model uses a very compressed quant ({lowQualityInfo.quantization ?? 'Q2 or lower'}).
                  Answers may be poor or nonsense. Pick a Q4 or higher model.
                </span>
              </div>
            ) : null}

            <Composer
              draft={draft}
              onDraftChange={setDraft}
              attachedFiles={attachedFiles}
              onAttach={() => void attachFiles()}
              onRemoveFile={removeFile}
              dragActive={dragActive}
              onSend={handleSend}
              onStop={() => void stopTask()}
              running={running}
              selectedModel={selectedModel}
              selectedModelInfo={selectedModelInfo}
              modelState={modelControl}
              switchingTo={switchingTo}
              switchingVariant={pendingVariant}
              models={boot.models}
              onSelectModel={(model) => void selectModel(model)}
              onSelectVariant={selectVariant}
              approvalMode={approvalMode}
              onSelectApprovalMode={(mode) => void selectApprovalMode(mode)}
              project={currentProject}
              projects={projects}
              onOpenProject={(path) => void openProject(path)}
              onChooseProject={() => void chooseProject()}
              onNewProject={openNewProject}
              onUseComputer={useComputer}
              openPopover={openPopover}
              onOpenPopover={setOpenPopover}
              onOpenModelSettings={() => openSettings('models')}
              onRetryModels={retryModels}
              commands={slashCommands}
              onRunSlash={handleRunSlash}
              textareaRef={textareaRef}
            />
            </div>
          ) : activeView === 'review' ? (
            <CodeReview
              project={currentProject}
              sessionDiffs={sessionDiffs}
              onOpenProject={() => void chooseProject()}
              onError={setBanner}
            />
          ) : (
            <BackgroundJobsPanel />
          )}
        </div>

        {settingsPresence.mounted ? (
          <SettingsView
            boot={boot}
            approvalMode={approvalMode}
            selectedModel={selectedModel}
            selectedModelInfo={selectedModelInfo}
            appearance={appearance}
            activeSessionId={activeSessionId}
            tab={settingsTab}
            closing={settingsPresence.closing}
            onTabChange={setSettingsTab}
            onClose={closeSettings}
            onApprovalModeChange={(mode) => void selectApprovalMode(mode)}
            onAppearanceChange={updateAppearance}
            onRefresh={refreshCatalog}
            onConnected={handleConnected}
            onError={setBanner}
          />
        ) : null}
      </main>

      {newProjectPresence.mounted ? (
        <div
          className={`modal-overlay ${newProjectPresence.closing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !creatingProject && !newProjectPresence.closing) {
              setNewProjectOpen(false)
              setNewProjectError(null)
            }
          }}
        >
          <form
            className="modal-card modal-new-project"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-project-title"
            onSubmit={(event) => {
              event.preventDefault()
              if (newProjectPresence.closing) return
              void createProject()
            }}
          >
            <div className="modal-head">
              <span className="modal-icon">
                <FolderPlus size={18} />
              </span>
              <div>
                <h2 id="new-project-title">New project</h2>
                <p>Create a folder and start working in it right away.</p>
              </div>
            </div>
            <label className="modal-field">
              <span>Project name</span>
              <input
                autoFocus
                value={newProjectName}
                onChange={(event) => {
                  setNewProjectName(event.target.value)
                  if (newProjectError) setNewProjectError(null)
                }}
                placeholder="my-new-project"
                disabled={creatingProject}
              />
            </label>
            <label className="modal-field">
              <span>
                Location <em>optional</em>
              </span>
              <div className="modal-folder-row">
                <input
                  value={newProjectParent}
                  onChange={(event) => setNewProjectParent(event.target.value)}
                  placeholder="Home folder"
                  disabled={creatingProject}
                />
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  onClick={() => void chooseNewProjectParent()}
                  disabled={creatingProject}
                >
                  <FolderOpen size={13} />
                  Browse…
                </button>
              </div>
            </label>
            <div className="modal-field">
              <span>Starter template</span>
              <div className="template-grid" role="radiogroup" aria-label="Starter template">
                {PROJECT_TEMPLATES.map((template) => {
                  const TemplateIcon = template.icon
                  const selected = newProjectTemplate === template.id
                  return (
                    <button
                      key={template.id}
                      className={`template-card ${selected ? 'selected' : ''}`}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setNewProjectTemplate(template.id)}
                      disabled={creatingProject}
                    >
                      <span className="template-icon">
                        <TemplateIcon size={15} />
                      </span>
                      <span className="template-text">
                        <span className="template-name">{template.name}</span>
                        <span className="template-desc">{template.description}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
            {newProjectError ? (
              <div className="modal-error" role="alert">
                <CircleAlert size={13} />
                <span>{newProjectError}</span>
              </div>
            ) : null}
            <div className="modal-actions">
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => {
                  setNewProjectOpen(false)
                  setNewProjectError(null)
                }}
                disabled={creatingProject}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary btn-small"
                type="submit"
                disabled={creatingProject || !newProjectName.trim()}
              >
                {creatingProject ? <Loader2 size={13} className="spin" /> : <FolderPlus size={13} />}
                {creatingProject ? 'Creating…' : 'Create project'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {deleteChatPresence.mounted && deleteChat ? (
        <div
          className={`modal-overlay ${deleteChatPresence.closing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deletingChat && !deleteChatPresence.closing) {
              setDeleteChatTarget(null)
            }
          }}
        >
          <div className="modal-card modal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="delete-chat-title">
            <div className="modal-head">
              <span className="modal-icon danger">
                <Trash2 size={18} />
              </span>
              <div>
                <h2 id="delete-chat-title">Delete chat?</h2>
                <p>
                  “{deleteChat.title || 'New chat'}” and all of its messages will be permanently deleted.
                  This cannot be undone.
                </p>
              </div>
            </div>
            <div className="modal-actions">
              <button
                className="btn btn-secondary btn-small"
                type="button"
                autoFocus
                onClick={() => setDeleteChatTarget(null)}
                disabled={deletingChat}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger btn-small"
                type="button"
                onClick={() => void confirmDeleteChat()}
                disabled={deletingChat}
              >
                {deletingChat ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                {deletingChat ? 'Deleting…' : 'Delete chat'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {removeProjectPresence.mounted && removeProject ? (
        <div
          className={`modal-overlay ${removeProjectPresence.closing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !removingProject && !removeProjectPresence.closing) {
              setRemoveProjectTarget(null)
            }
          }}
        >
          <div className="modal-card modal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="remove-project-title">
            <div className="modal-head">
              <span className="modal-icon">
                <Folder size={18} />
              </span>
              <div>
                <h2 id="remove-project-title">Remove project?</h2>
                <p>
                  “{removeProject.name}” will be removed from the sidebar and recent projects. Its folder
                  and files stay on disk.
                </p>
              </div>
            </div>
            <div className="modal-actions">
              <button
                className="btn btn-secondary btn-small"
                type="button"
                autoFocus
                onClick={() => setRemoveProjectTarget(null)}
                disabled={removingProject}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger btn-small"
                type="button"
                onClick={() => void confirmRemoveProject()}
                disabled={removingProject}
              >
                {removingProject ? <Loader2 size={13} className="spin" /> : <X size={13} />}
                {removingProject ? 'Removing…' : 'Remove project'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
