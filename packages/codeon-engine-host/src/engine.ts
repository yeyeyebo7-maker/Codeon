import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { normalizeProjectTemplate, projectTemplateFiles } from './templates.js'
import { pathToFileURL } from 'node:url'

import { Codeon } from '@codeon/sdk'

import { takeStartupNotice, type EnginePaths } from './env'
import { isLowQualityQuant } from './local-gguf'
import { LOCAL_MODELS_PROVIDER_ID, LocalModelsService, type LocalModelInfo, type LocalStatus } from './local-models'
import { reconcileModelSelection, type CatalogStatus } from './model-selection'
import {
  canonicalModelKey,
  limitPolicyForProvider,
  normalizeModelRef,
  providerReceipt,
  sameModelIdentity,
  sameModelRef,
  RoutingLog,
  type ModelRef,
  type RuntimeReceipt,
} from './model-routing'

type ApprovalMode = 'ask' | 'auto' | 'plan'

type TypographyRole = 'ui' | 'content' | 'heading' | 'code' | 'terminal' | 'editor'

type TypographyRoleSettings = {
  font: string
  weight: number
  size: number
  lineHeight: number
  letterSpacing: number
}

type TypographySettings = Record<TypographyRole, TypographyRoleSettings>

type AppearanceSettings = {
  theme: string
  font: string
  fontSize: number
  background: string
  backgroundImage: string | null
  backgroundDim: number
  typography: TypographySettings
}

type Settings = {
  recentProjects: string[]
  hiddenProjects: string[]
  lastProject: string | null
  selectedModel: ModelRef | null
  approvalMode: ApprovalMode
  appearance: AppearanceSettings
  localModelDir: string | null
}

type RpcRequest = {
  id: number
  method: string
  params?: Record<string, any>
}

type Send = (message: unknown) => void

type CatalogData = {
  models: any[]
  providers: any[]
  integrations: any[]
  localRuntimes: any[]
  defaultModel: ModelRef | null
  commands: Array<{ name: string; description: string }>
}

type CatalogResult = CatalogData & {
  catalogStatus: 'ready' | 'error'
  catalogError: string | null
}

type UiTool = {
  id: string
  name: string
  input: any
  status: 'running' | 'done' | 'error'
  output?: string
  error?: string
  metadata?: any
  content?: any[]
  createdAt: number
}

type UiFile = {
  name: string
  mime?: string
  previewUrl?: string
}

type UiMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  reasoning: string
  tools: UiTool[]
  files?: UiFile[]
  createdAt: number
  status: 'streaming' | 'done' | 'error' | 'cancelled'
  error?: string
  model?: string
  agent?: string
  receipt?: ModelReceiptMeta
}

type ModelReceiptMeta = {
  modelKey: string
  verification: RuntimeReceipt['verification']
  runtimeKind: RuntimeReceipt['runtime']['kind']
  instanceId: string
  enginePath?: string
  modelPath?: string
  modelBuild?: string
  alias?: string
}

const DEFAULT_TYPOGRAPHY: TypographySettings = {
  ui: { font: 'inter', weight: 400, size: 14, lineHeight: 1.5, letterSpacing: -0.006 },
  content: { font: 'inter', weight: 400, size: 14, lineHeight: 1.6, letterSpacing: -0.003 },
  heading: { font: 'inter', weight: 600, size: 26, lineHeight: 1.25, letterSpacing: -0.02 },
  code: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.55, letterSpacing: 0 },
  terminal: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.5, letterSpacing: 0 },
  editor: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.55, letterSpacing: 0 },
}

const TYPOGRAPHY_ROLES: TypographyRole[] = ['ui', 'content', 'heading', 'code', 'terminal', 'editor']

const TYPOGRAPHY_RANGES: Record<
  TypographyRole,
  { size: [number, number]; lineHeight: [number, number]; letterSpacing: [number, number] }
> = {
  ui: { size: [11, 22], lineHeight: [1.15, 2.2], letterSpacing: [-0.05, 0.15] },
  content: { size: [11, 24], lineHeight: [1.1, 2.4], letterSpacing: [-0.05, 0.15] },
  heading: { size: [16, 52], lineHeight: [1, 1.8], letterSpacing: [-0.08, 0.2] },
  code: { size: [10, 24], lineHeight: [1.1, 2.2], letterSpacing: [-0.05, 0.2] },
  terminal: { size: [10, 24], lineHeight: [1, 2.2], letterSpacing: [-0.05, 0.2] },
  editor: { size: [10, 24], lineHeight: [1.1, 2.2], letterSpacing: [-0.05, 0.2] },
}

const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'codeon',
  font: 'inter',
  fontSize: 14,
  background: 'none',
  backgroundImage: null,
  backgroundDim: 35,
  typography: DEFAULT_TYPOGRAPHY,
}

const DEFAULT_SETTINGS: Settings = {
  recentProjects: [],
  hiddenProjects: [],
  lastProject: null,
  selectedModel: null,
  approvalMode: 'ask',
  appearance: DEFAULT_APPEARANCE,
  localModelDir: null,
}

const CUSTOM_PROVIDER_PREFIX = 'custom-'
const CUSTOM_PROVIDER_PACKAGE = '@codeon/ai/providers/openai-compatible'

// llama.cpp turns `enable_thinking` on by default for templates that support it. Qwen3.5
// models give their best answers with thinking off, using the sampling from their model card.
const LOCAL_QWEN35_SAMPLING = {
  off: { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 1.5, repetition_penalty: 1.0 },
  thinking: { temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 1.5, repetition_penalty: 1.0 },
}

const LOCAL_THINKING_VARIANTS = ['none', 'thinking'] as const

type LocalModelProfile = {
  body: Record<string, unknown>
  variants: Array<{ id: string; body: Record<string, unknown> }>
  variantIds: string[]
}

/** One request profile per local model: thinking off by default, with an optional Thinking variant. */
function localModelProfile(model: Pick<LocalModelInfo, 'supportsThinking' | 'qwen35'>): LocalModelProfile {
  const offBody: Record<string, unknown> = {}
  const thinkingBody: Record<string, unknown> = {}
  if (model.supportsThinking) {
    offBody.chat_template_kwargs = { enable_thinking: false }
    thinkingBody.chat_template_kwargs = { enable_thinking: true }
  }
  if (model.qwen35) {
    Object.assign(offBody, LOCAL_QWEN35_SAMPLING.off)
    Object.assign(thinkingBody, LOCAL_QWEN35_SAMPLING.thinking)
  }
  const variants = model.supportsThinking
    ? [
        { id: LOCAL_THINKING_VARIANTS[0], body: offBody },
        { id: LOCAL_THINKING_VARIANTS[1], body: thinkingBody },
      ]
    : []
  return { body: offBody, variants, variantIds: variants.map((variant) => variant.id) }
}
const LOCAL_MODELS_PLACEHOLDER_BASE_URL = 'http://127.0.0.1:18080/v1'
const AGENT_INSTRUCTIONS_MAX_WORDS = 1_000_000

function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

function skillSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function skillDocument(name: string, description: string, body: string): string {
  const cleanName = name.trim().replace(/\s+/g, ' ') || 'skill'
  const cleanDescription = description.trim().replace(/\s+/g, ' ') || cleanName
  return `---\nname: ${cleanName}\ndescription: ${cleanDescription}\n---\n\n${body.trim()}\n`
}

function readSkillTitle(content: string, fallback: string): { name: string; description: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content)
  if (!match) return { name: fallback, description: fallback, body: content.trim() }
  const fields: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':')
    if (separator <= 0) continue
    fields[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim()
  }
  const name = fields.name || fallback
  return {
    name,
    description: fields.description || name,
    body: content.slice(match[0].length).trim(),
  }
}

function receiptMeta(receipt: RuntimeReceipt): ModelReceiptMeta {
  return {
    modelKey: canonicalModelKey(receipt.resolved),
    verification: receipt.verification,
    runtimeKind: receipt.runtime.kind,
    instanceId: receipt.runtime.instanceId,
    enginePath: receipt.runtime.enginePath,
    modelPath: receipt.runtime.modelPath,
    modelBuild: receipt.runtime.modelBuild,
    alias: receipt.runtime.alias,
  }
}

const LOCAL_PROVIDERS = [
  { id: 'ollama', name: 'Ollama', endpoint: 'http://127.0.0.1:11434' },
  { id: 'lmstudio', name: 'LM Studio', endpoint: 'http://127.0.0.1:1234' },
  { id: 'vllm', name: 'vLLM', endpoint: 'http://127.0.0.1:8000' },
] as const

const POPULAR_INTEGRATIONS = [
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'groq',
  'mistral',
  'deepseek',
  'xai',
  'github-copilot',
  'google-ai-plan',
]

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isDirectory(dir: string): boolean {
  try {
    return existsSync(dir) && statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function pathKey(dir: string): string {
  const resolved = path.resolve(dir).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function sanitizeText(input: string): string {
  let text = input.trim()
  if (!text) return 'Something went wrong.'
  if (
    /free models/i.test(text) ||
    /UpgradeRequired/i.test(text)
  ) {
    return 'This model needs a provider account or API key. Connect a provider or use a local model.'
  }
  text = text.replace(/^Error invoking remote method '[^']+':\s*/i, '')
  text = text.replace(/^ClientError:\s*/i, '')
  return text.replace(/\bCodex\b/g, 'Codeon')
}

function sanitizeLabel(value: string): string {
  return value.trim()
}

function sanitizeIntegrationLabel(value: string): string {
  return value
    .replace(/Codex browser \(legacy\)/gi, 'Browser sign-in (legacy)')
    .replace(/Codex device code \(legacy\)/gi, 'Device code sign-in (legacy)')
    .replace(/\bCodex\b/g, 'ChatGPT')
}

function sanitizeForm(form: any): any {
  if (!Array.isArray(form)) return form ?? null
  return form.map((field: any) => {
    if (!field || typeof field !== 'object') return field
    return {
      ...field,
      ...(typeof field.title === 'string' ? { title: sanitizeIntegrationLabel(field.title) } : {}),
      ...(typeof field.description === 'string' ? { description: sanitizeIntegrationLabel(field.description) } : {}),
      ...(typeof field.placeholder === 'string' ? { placeholder: sanitizeIntegrationLabel(field.placeholder) } : {}),
      ...(Array.isArray(field.options)
        ? {
            options: field.options.map((option: any) =>
              option && typeof option === 'object'
                ? {
                    ...option,
                    ...(typeof option.label === 'string' ? { label: sanitizeIntegrationLabel(option.label) } : {}),
                    ...(typeof option.description === 'string'
                      ? { description: sanitizeIntegrationLabel(option.description) }
                      : {}),
                  }
                : option,
            ),
          }
        : {}),
    }
  })
}

function sanitizeOAuthAttempt(attempt: any): any {
  if (!attempt || typeof attempt !== 'object') return attempt
  return {
    ...attempt,
    ...(typeof attempt.instructions === 'string' && attempt.instructions.trim()
      ? { instructions: sanitizeText(attempt.instructions) }
      : {}),
    ...(typeof attempt.notice === 'string' && attempt.notice.trim()
      ? { notice: sanitizeText(attempt.notice) }
      : {}),
  }
}

function sanitizeError(error: any): { type?: string; message: string; status?: number } {
  if (!error) return { message: 'Something went wrong.' }
  if (typeof error === 'string') return { message: sanitizeText(error) }
  const candidates = [
    error.message,
    error.cause?.message,
    error.error?.message,
    error.detail,
    error._tag,
  ]
  const raw = candidates.find((value) => typeof value === 'string' && value.trim()) || 'Something went wrong.'
  return {
    type: typeof error.type === 'string' ? error.type : typeof error._tag === 'string' ? error._tag : undefined,
    message: sanitizeText(raw),
    status: typeof error.status === 'number' ? error.status : undefined,
  }
}

function errorMessage(error: unknown): string {
  return sanitizeError(error).message
}

function rulesetFor(mode: ApprovalMode) {
  if (mode === 'auto') {
    // Auto-approve is full access: commands, file edits, reading, web search, and every other tool.
    return [
      { action: 'artifact_publish', resource: '*', effect: 'allow' as const },
      { action: '*', resource: '*', effect: 'allow' as const },
    ]
  }
  if (mode === 'plan') {
    return [
      { action: 'edit', resource: '*', effect: 'deny' as const },
      { action: 'shell', resource: '*', effect: 'ask' as const },
    ]
  }
  return [
    { action: 'shell', resource: '*', effect: 'ask' as const },
    { action: 'edit', resource: '*', effect: 'ask' as const },
  ]
}

function agentFor(mode: ApprovalMode): string {
  return mode === 'plan' ? 'plan' : 'build'
}

function clampNumber(value: unknown, fallback: number, min: number, max: number, decimals = 2): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const clamped = Math.min(max, Math.max(min, num))
  const factor = 10 ** decimals
  return Math.round(clamped * factor) / factor
}

function normalizeTypography(
  input: any,
  base: TypographySettings,
  legacy?: { font?: string; size?: number },
): TypographySettings {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : null
  const out = {} as TypographySettings
  for (const role of TYPOGRAPHY_ROLES) {
    const fallback = base[role] ?? DEFAULT_TYPOGRAPHY[role]
    const raw = source?.[role] && typeof source[role] === 'object' ? source[role] : {}
    const range = TYPOGRAPHY_RANGES[role]
    const legacyRoles = role === 'ui' || role === 'content' || role === 'heading'
    const font =
      typeof raw.font === 'string' && raw.font.trim()
        ? raw.font.trim().slice(0, 60)
        : !source && legacy?.font && legacyRoles
          ? legacy.font
          : fallback.font
    const weight = Math.min(
      900,
      Math.max(100, Math.round(clampNumber(raw.weight, fallback.weight, 100, 900, 0) / 100) * 100),
    )
    const fallbackSize =
      !source && legacy?.size && (role === 'ui' || role === 'content') ? legacy.size : fallback.size
    out[role] = {
      font,
      weight,
      size: clampNumber(raw.size, fallbackSize, range.size[0], range.size[1], 2),
      lineHeight: clampNumber(raw.lineHeight, fallback.lineHeight, range.lineHeight[0], range.lineHeight[1], 2),
      letterSpacing: clampNumber(
        raw.letterSpacing,
        fallback.letterSpacing,
        range.letterSpacing[0],
        range.letterSpacing[1],
        4,
      ),
    }
  }
  return out
}

function normalizeAppearance(input: any, base: AppearanceSettings = DEFAULT_APPEARANCE): AppearanceSettings {
  const source = input && typeof input === 'object' ? input : {}
  const text = (value: unknown, fallback: string, max = 40): string => {
    if (typeof value !== 'string') return fallback
    const trimmed = value.trim().slice(0, max)
    return trimmed || fallback
  }
  const clamp = (value: unknown, fallback: number, min: number, max: number): number => {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : fallback
    return Math.min(max, Math.max(min, Math.round(num)))
  }
  const imageRaw = source.backgroundImage === undefined ? base.backgroundImage : source.backgroundImage
  const backgroundImage =
    typeof imageRaw === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(imageRaw) && imageRaw.length <= 7_000_000
      ? imageRaw
      : imageRaw === null || imageRaw === ''
        ? null
        : base.backgroundImage
  const legacyFont = typeof source.font === 'string' && source.font.trim() ? source.font.trim().slice(0, 40) : undefined
  const legacySize =
    typeof source.fontSize === 'number' && Number.isFinite(source.fontSize)
      ? clamp(source.fontSize, base.fontSize, 12, 20)
      : undefined
  const typography = normalizeTypography(source.typography, base.typography ?? DEFAULT_TYPOGRAPHY, {
    font: legacyFont,
    size: legacySize,
  })
  return {
    theme: text(source.theme, base.theme),
    font: typography.ui.font,
    fontSize: Math.min(20, Math.max(12, Math.round(typography.ui.size))),
    background: text(source.background, base.background),
    backgroundImage,
    backgroundDim: clamp(source.backgroundDim, base.backgroundDim, 0, 85),
    typography,
  }
}

function mapSession(session: any) {
  const busy = Boolean(
    session?.time?.busy && (!session?.time?.idle || session.time.busy > session.time.idle),
  )
  return {
    id: String(session?.id ?? ''),
    title: String(session?.title || 'New chat'),
    directory: String(session?.location?.directory ?? ''),
    createdAt: Number(session?.time?.created ?? 0),
    updatedAt: Number(session?.time?.updated ?? session?.time?.created ?? 0),
    busy,
    outcome: session?.outcome ?? null,
    agent: session?.agent ?? null,
    model: session?.model ?? null,
  }
}

function mapTool(part: any): UiTool {
  const state = part?.state ?? {}
  let status: UiTool['status'] = 'running'
  if (state.status === 'completed') status = 'done'
  else if (state.status === 'error') status = 'error'
  const content = Array.isArray(state.content) ? state.content : []
  const output = content
    .filter((item: any) => item?.type === 'text')
    .map((item: any) => String(item.text ?? ''))
    .join('\n')
  const fileNames = content
    .filter((item: any) => item?.type === 'file')
    .map((item: any) => String(item.name || item.uri || 'file'))
  const combined = [output, fileNames.length ? `Files: ${fileNames.join(', ')}` : '']
    .filter(Boolean)
    .join('\n')
  return {
    id: String(part?.id ?? ''),
    name: String(part?.name ?? 'tool'),
    input: state.input ?? {},
    status,
    output: combined || undefined,
    error: state.error ? sanitizeError(state.error).message : undefined,
    metadata: state.metadata,
    content,
    createdAt: Number(part?.time?.created ?? Date.now()),
  }
}

function mapUserFile(file: any): UiFile | undefined {
  if (!file || typeof file !== 'object') return undefined
  const mime = typeof file.mime === 'string' && file.mime ? file.mime : undefined
  const name =
    typeof file.name === 'string' && file.name.trim()
      ? file.name.trim()
      : mime?.startsWith('image/')
        ? 'Image'
        : mime?.startsWith('video/')
          ? 'Video'
          : 'File'
  const data = typeof file.data === 'string' ? file.data : ''
  const previewUrl =
    mime?.startsWith('image/') && data && data.length <= 8_000_000 ? `data:${mime};base64,${data}` : undefined
  return { name, ...(mime ? { mime } : {}), ...(previewUrl ? { previewUrl } : {}) }
}

function mapMessages(raw: any[]): UiMessage[] {
  const out: UiMessage[] = []
  let lastAssistant: UiMessage | null = null

  for (const message of raw) {
    if (!message || typeof message !== 'object') continue
    if (message.type === 'user') {
      const files = Array.isArray(message.files)
        ? message.files.map(mapUserFile).filter((file: UiFile | undefined): file is UiFile => Boolean(file))
        : []
      out.push({
        id: String(message.id),
        role: 'user',
        text: String(message.text ?? ''),
        reasoning: '',
        tools: [],
        ...(files.length > 0 ? { files } : {}),
        createdAt: Number(message.time?.created ?? Date.now()),
        status: 'done',
      })
      lastAssistant = null
      continue
    }

    if (message.type === 'assistant') {
      const content = Array.isArray(message.content) ? message.content : []
      const text = content
        .filter((part: any) => part?.type === 'text')
        .map((part: any) => String(part.text ?? ''))
        .join('')
      const reasoning = content
        .filter((part: any) => part?.type === 'reasoning')
        .map((part: any) => String(part.text ?? ''))
        .join('')
      const tools = content.filter((part: any) => part?.type === 'tool').map(mapTool)
      const error = message.error ? sanitizeError(message.error).message : undefined
      const completed = Boolean(message.time?.completed || message.finish)
      const status: UiMessage['status'] = error ? 'error' : completed ? 'done' : 'streaming'
      const mapped: UiMessage = {
        id: String(message.id),
        role: 'assistant',
        text,
        reasoning,
        tools,
        createdAt: Number(message.time?.created ?? Date.now()),
        status,
        error,
        model: message.model ? `${message.model.providerID}/${message.model.id}` : undefined,
        agent: message.agent,
      }
      out.push(mapped)
      lastAssistant = mapped
      continue
    }

    if (message.type === 'idle') {
      if (lastAssistant) {
        if (message.outcome === 'failed') {
          lastAssistant.status = 'error'
          if (!lastAssistant.error && message.error) {
            lastAssistant.error = sanitizeError(message.error).message
          }
        } else if (message.outcome === 'interrupted') {
          lastAssistant.status = 'cancelled'
        } else if (lastAssistant.status === 'streaming') {
          lastAssistant.status = 'done'
        }
      }
      continue
    }

    if (message.type === 'shell') {
      const tool: UiTool = {
        id: String(message.shellID ?? message.id),
        name: 'shell',
        input: { command: message.command ?? '' },
        status:
          message.status === 'completed' ? 'done' : message.status === 'error' ? 'error' : 'running',
        output: typeof message.output === 'string' ? message.output : undefined,
        createdAt: Number(message.time?.created ?? Date.now()),
      }
      if (lastAssistant) {
        lastAssistant.tools.push(tool)
      } else {
        const mapped: UiMessage = {
          id: String(message.id),
          role: 'assistant',
          text: '',
          reasoning: '',
          tools: [tool],
          createdAt: tool.createdAt,
          status: 'done',
        }
        out.push(mapped)
        lastAssistant = mapped
      }
    }
  }

  return out
}

function buildAnswer(method: any, answer?: Record<string, any>): Record<string, any> | undefined {
  const out: Record<string, any> = { ...(answer ?? {}) }
  for (const field of method?.form ?? []) {
    if (field?.hidden && out[field.key] === undefined && field.default !== undefined) {
      out[field.key] = field.default
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function shortHash(value: string): string {
  let hash = 5381
  for (let i = 0; i < value.length; i++) hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0
  return hash.toString(16)
}

function findExecutable(names: string[]): string | null {
  const rawPath = process.env.PATH || process.env.Path || ''
  const dirs = rawPath.split(path.delimiter).filter(Boolean)
  const extensions = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat', '.com'] : ['']
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of extensions) {
        const candidate = path.join(dir, `${name}${ext}`)
        try {
          if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
        } catch {
          // Ignore unreadable PATH entries.
        }
      }
    }
  }
  return null
}

function slugifyProvider(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
}

function normalizeBaseURL(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error('Enter a valid URL that starts with http:// or https://.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Enter a valid URL that starts with http:// or https://.')
  }
  if (url.pathname === '' || url.pathname === '/') return `${url.origin}/v1`
  return trimmed
}

function prettyModelName(id: string): string {
  const tail = id.split('/').pop() || id
  return tail.length > 0 ? tail : id
}

export class Engine {
  private sdk!: Awaited<ReturnType<typeof Codeon.create>>
  private settings: Settings
  private readonly paths: EnginePaths
  private readonly send: Send
  private readonly locationCache = new Map<string, Promise<void>>()
  private readonly catalogCache = new Map<string, CatalogData>()
  private eventAbort = new AbortController()
  private readonly activeSessions = new Set<string>()
  private closed = false
  private connected = false
  private readonly localModels: LocalModelsService
  private localInit: Promise<void> | null = null
  private localProviderBaseUrl: string | null = null
  private readonly routingLog: RoutingLog
  private readonly sessionReceipts = new Map<string, RuntimeReceipt>()
  private readonly sessionModels = new Map<string, ModelRef>()
  private globalReceipt: RuntimeReceipt | null = null
  private localLibraryQueue: Promise<void> = Promise.resolve()
  private localLibraryQueued = false
  private readonly switching = new Set<string>()
  private modelLock: Promise<void> = Promise.resolve()
  private selectionGeneration = 0

  constructor(paths: EnginePaths, send: Send) {
    this.paths = paths
    this.send = send
    this.routingLog = new RoutingLog(paths.dataDir)
    this.settings = this.loadSettings()
    this.localModels = new LocalModelsService({
      dataDir: this.paths.dataDir,
      logDir: path.join(this.paths.dataDir, 'logs'),
      getModelDir: () => this.localModelDir(),
      emit: (event, data) => {
        this.emit(event, data)
        if (event === 'local.library' && this.sdk) this.queueLocalLibrary()
      },
    })
  }

  private localModelDir(): string {
    return this.settings.localModelDir ?? path.join(this.paths.dataDir, 'models')
  }

  /** Serialize model switches so two chats or an auto-select cannot race the same local runtime. */
  private async withModelLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.modelLock
    let release!: () => void
    this.modelLock = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous.catch(() => undefined)
    try {
      return await fn()
    } finally {
      release()
    }
  }

  private globalInstructionsPath(): string {
    return path.join(this.paths.dataDir, 'agent-instructions.md')
  }

  private projectInstructionsPath(directory: string): string {
    return path.join(directory, '.codeon', 'instructions.md')
  }

  private userSkillsDir(): string {
    return path.join(this.paths.dataDir, 'skills')
  }

  private projectSkillsDir(directory: string): string {
    return path.join(directory, '.agents', 'skills')
  }

  private syncConfigFiles(directory = this.currentLocation()): boolean {
    const config = this.readConfigFile()
    const managedInstructions = [this.globalInstructionsPath(), this.projectInstructionsPath(directory)]
    const existingInstructions = Array.isArray(config.instructions)
      ? config.instructions.filter((item: unknown): item is string => typeof item === 'string')
      : []
    const kept = existingInstructions.filter((item) => !managedInstructions.some((file) => pathKey(file) === pathKey(item)))
    const active = managedInstructions.filter((file) => {
      try {
        return existsSync(file) && statSync(file).isFile() && statSync(file).size > 0
      } catch {
        return false
      }
    })
    const instructions = [...active, ...kept]
    const skillsPaths = [
      this.userSkillsDir(),
      path.join(directory, '.codeon', 'skills'),
      this.projectSkillsDir(directory),
      path.join(directory, '.claude', 'skills'),
    ]
    const existingSkills =
      config.skills && typeof config.skills === 'object' && !Array.isArray(config.skills) ? config.skills : {}
    const existingSkillPaths = Array.isArray((existingSkills as any).paths)
      ? (existingSkills as any).paths.filter((item: unknown): item is string => typeof item === 'string')
      : []
    const mergedSkillPaths = [...skillsPaths]
    for (const item of existingSkillPaths) {
      if (!mergedSkillPaths.some((existing) => pathKey(existing) === pathKey(item))) mergedSkillPaths.push(item)
    }
    const nextSkills = { ...existingSkills, paths: mergedSkillPaths }
    // Desktop clients cannot answer the web-search provider form, so use automatic provider order.
    const nextWebsearch =
      config.websearch === undefined
        ? { provider: 'auto' }
        : config.websearch?.provider === 'random'
          ? { ...config.websearch, provider: 'auto' }
          : config.websearch
    const next = { ...config, instructions, skills: nextSkills, websearch: nextWebsearch }
    if (
      JSON.stringify(config.instructions) === JSON.stringify(instructions) &&
      JSON.stringify(config.skills) === JSON.stringify(nextSkills) &&
      JSON.stringify(config.websearch) === JSON.stringify(nextWebsearch)
    ) {
      return false
    }
    this.writeConfigFile(next)
    return true
  }

  private async applyConfigChange(directory = this.currentLocation()): Promise<void> {
    this.syncConfigFiles(directory)
    this.locationCache.delete(path.resolve(directory))
    try {
      await this.sdk.location.reload()
    } catch {
      // reload is best effort
    }
    await this.ensureLocation(directory)
  }

  private async ensureLocalInitialized(): Promise<void> {
    if (!this.localInit) {
      this.localInit = this.localModels.init().catch((error) => {
        this.localInit = null
        throw error
      })
    }
    await this.localInit
  }

  private loadSettings(): Settings {
    try {
      if (!existsSync(this.paths.settingsPath)) {
        return { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_APPEARANCE } }
      }
      const parsed = JSON.parse(readFileSync(this.paths.settingsPath, 'utf8'))
      const approvalMode: ApprovalMode =
        parsed?.approvalMode === 'auto' || parsed?.approvalMode === 'plan' ? parsed.approvalMode : 'ask'
      const recentProjects = Array.isArray(parsed?.recentProjects)
        ? parsed.recentProjects.filter((item: unknown): item is string => typeof item === 'string')
        : []
      const hiddenProjects = Array.isArray(parsed?.hiddenProjects)
        ? parsed.hiddenProjects.filter((item: unknown): item is string => typeof item === 'string')
        : []
      const lastProject =
        typeof parsed?.lastProject === 'string' && isDirectory(parsed.lastProject) ? parsed.lastProject : null
      return {
        recentProjects: recentProjects.filter((item: string) => isDirectory(item)).slice(0, 12),
        hiddenProjects,
        lastProject,
        selectedModel: normalizeModelRef(parsed?.selectedModel),
        approvalMode,
        appearance: normalizeAppearance(parsed?.appearance, { ...DEFAULT_APPEARANCE }),
        localModelDir:
          typeof parsed?.localModelDir === 'string' && isDirectory(parsed.localModelDir)
            ? path.resolve(parsed.localModelDir)
            : null,
      }
    } catch {
      return { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_APPEARANCE } }
    }
  }

  private configFilePath(): string {
    return path.join(this.paths.configDir, 'codeon.json')
  }

  private readConfigFile(): Record<string, any> {
    try {
      if (!existsSync(this.configFilePath())) return {}
      const parsed = JSON.parse(readFileSync(this.configFilePath(), 'utf8'))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }

  private writeConfigFile(config: Record<string, any>): void {
    mkdirSync(path.dirname(this.configFilePath()), { recursive: true })
    writeFileSync(this.configFilePath(), `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  }

  private async waitForProviderModels(providerID: string, timeoutMs = 8000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const result = await this.sdk.model.list({ location: { directory: this.currentLocation() } })
        const models = (result.data ?? []) as any[]
        if (models.some((model) => model.providerID === providerID)) return
      } catch {
        // The provider catalog is still reloading.
      }
      await sleep(250)
    }
  }

  /** Finish every provider connection the same way: reload, wait for its models, then prefer it. */
  private async finishProviderConnection(integrationID: string, timeoutMs = 6000) {
    await this.reloadLocation()
    if (integrationID) await this.waitForProviderModels(integrationID, timeoutMs)
    return {
      ok: true,
      ...(await this.snapshot(this.currentLocation(), { preferredProviderID: integrationID || null })),
    }
  }

  private saveSettings(): void {
    try {
      writeFileSync(this.paths.settingsPath, `${JSON.stringify(this.settings, null, 2)}\n`, 'utf8')
    } catch (error) {
      process.stderr.write(`[codeon-engine] settings save failed: ${errorMessage(error)}\n`)
    }
  }

  /**
   * Keep the managed "Local Models" provider in codeon.json in sync with the
   * GGUF files in the model folder. When a llama.cpp server is running, the
   * provider points at it; otherwise it points at a placeholder loopback URL.
   */
  private async syncLocalProvider(): Promise<boolean> {
    const models = await this.localModels.scanModels()
    const config = this.readConfigFile()
    const providers =
      config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
        ? { ...config.providers }
        : {}
    const existing = providers[LOCAL_MODELS_PROVIDER_ID]
    let changed = false
    if (models.length === 0) {
      this.localProviderBaseUrl = null
      if (existing) {
        delete providers[LOCAL_MODELS_PROVIDER_ID]
        config.providers = providers
        this.writeConfigFile(config)
        changed = true
      }
    } else {
      const baseURL = this.localModels.runningBaseUrl ?? LOCAL_MODELS_PLACEHOLDER_BASE_URL
      const modelConfigs: Record<string, any> = {}
      for (const model of models) {
        const profile = localModelProfile(model)
        modelConfigs[model.id] = {
          name: model.displayName,
          modelID: model.id,
          local: true,
          ...(Number.isFinite(model.sizeBytes) ? { sizeBytes: model.sizeBytes } : {}),
          ...(model.paramsB !== null && Number.isFinite(model.paramsB) ? { paramsB: model.paramsB } : {}),
          capabilities: { tools: true, input: ['text'], output: ['text'] },
          body: profile.body,
          variants: profile.variants,
          limit: {
            context: model.contextTokens,
            output: Math.min(8192, Math.max(1024, Math.floor(model.contextTokens / 2))),
          },
        }
      }
      const next = {
        name: 'Local Models',
        package: CUSTOM_PROVIDER_PACKAGE,
        settings: { baseURL },
        models: modelConfigs,
      }
      this.localProviderBaseUrl = baseURL
      if (JSON.stringify(existing) !== JSON.stringify(next)) {
        providers[LOCAL_MODELS_PROVIDER_ID] = next
        config.providers = providers
        this.writeConfigFile(config)
        changed = true
      }
    }
    // Reload only when the SDK catalog does not already match the config on disk.
    // This keeps no-op syncs cheap while still repairing a stale start-up catalog.
    let reloadNeeded = changed
    if (!reloadNeeded && this.sdk) {
      try {
        const result = await this.sdk.model.list({ location: { directory: this.currentLocation() } })
        const visible = new Set(
          ((result.data ?? []) as any[])
            .filter((model) => model.providerID === LOCAL_MODELS_PROVIDER_ID)
            .map((model) => String(model.id)),
        )
        reloadNeeded =
          models.some((model) => !visible.has(model.id)) || (models.length === 0 && visible.size > 0)
      } catch {
        reloadNeeded = true
      }
    }
    if (reloadNeeded && this.sdk) {
      await this.reloadLocation()
      if (models.length > 0) await this.waitForProviderModels(LOCAL_MODELS_PROVIDER_ID, 8000)
    }
    return changed
  }

  private async ensureLocalModelReady(model: ModelRef | null): Promise<RuntimeReceipt> {
    if (!model) throw new Error('Choose a model first.')
    if (model.providerID !== LOCAL_MODELS_PROVIDER_ID) return providerReceipt(model, model)
    await this.ensureLocalInitialized()
    const info = await this.localModels.findModel(model.id)
    if (!info) {
      throw new Error('That local model is not in the model folder anymore. Pick another local model or download it again.')
    }
    const wasRunning = this.localModels.runningBaseUrl
    let loaded: Awaited<ReturnType<LocalModelsService['ensureEngine']>>
    try {
      loaded = await this.localModels.ensureEngine(info)
    } catch (error) {
      this.invalidateLocalReceipts()
      this.routingLog.write({
        event: 'routing.failed',
        requested: model,
        reason: errorMessage(error),
      })
      throw error
    }
    const { baseUrl, receipt: engineReceipt } = loaded
    if (wasRunning !== baseUrl || this.localProviderBaseUrl !== baseUrl) {
      await this.syncLocalProvider()
    }
    return {
      ...engineReceipt,
      requested: { providerID: LOCAL_MODELS_PROVIDER_ID, id: model.id },
      resolved: model,
      verifiedAt: Date.now(),
      fallback: false,
    }
  }

  private invalidateLocalReceipts(): void {
    for (const [sessionID, receipt] of this.sessionReceipts) {
      if (receipt.resolved.providerID === LOCAL_MODELS_PROVIDER_ID) this.sessionReceipts.delete(sessionID)
    }
    if (this.globalReceipt?.resolved.providerID === LOCAL_MODELS_PROVIDER_ID) this.globalReceipt = null
  }

  private queueLocalLibrary(): void {
    if (this.closed) return
    if (this.localLibraryQueued) return
    this.localLibraryQueued = true
    this.localLibraryQueue = this.localLibraryQueue
      .then(async () => {
        this.localLibraryQueued = false
        await this.handleLocalLibrary()
      })
      .catch((error) => {
        this.localLibraryQueued = false
        process.stderr.write(`[codeon-engine] local library sync failed: ${errorMessage(error)}\n`)
      })
  }

  private async handleLocalLibrary(): Promise<void> {
    if (this.closed || !this.sdk) return
    await this.ensureLocalInitialized()
    await this.syncLocalProvider()
    const status = await this.localModels.status(false)
    const selected = this.settings.selectedModel
    const selectedMissing =
      selected?.providerID === LOCAL_MODELS_PROVIDER_ID && !status.models.some((model) => model.id === selected.id)
    if (selectedMissing) {
      this.settings.selectedModel = null
      this.globalReceipt = null
      this.saveSettings()
      this.emit('model.selection', { model: null })
    }
    if (this.settings.selectedModel) return
    // No model selected: make the newest finished download the active local model immediately.
    const finished = status.downloads
      .filter(
        (item) =>
          item.status === 'completed' &&
          item.files.every((part) => existsSync(part.destination)) &&
          status.models.some((model) => pathKey(model.path) === pathKey(item.files[0]?.destination ?? item.destination)),
      )
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
    const newest = finished[0]
    if (!newest) return
    const info = status.models.find(
      (model) => pathKey(model.path) === pathKey(newest.files[0]?.destination ?? newest.destination),
    )
    if (!info) return
    const generation = this.selectionGeneration
    try {
      const target: ModelRef = { providerID: LOCAL_MODELS_PROVIDER_ID, id: info.id }
      const selected = await this.selectGlobalModel(target, { auto: true, expectedGeneration: generation })
      if (!selected) {
        this.routingLog.write({
          event: 'download.auto-select.skipped',
          model: info.id,
          reason: 'A newer model selection was made while the download was finishing.',
        })
      }
    } catch (error) {
      this.routingLog.write({ event: 'download.auto-select.failed', model: info.id, reason: errorMessage(error) })
    }
  }

  async start(): Promise<void> {
    this.closed = false
    this.connected = false
    this.eventAbort = new AbortController()
    await this.ensureLocalInitialized()
    try {
      this.syncConfigFiles()
    } catch (error) {
      process.stderr.write(`[codeon-engine] config sync failed: ${errorMessage(error)}\n`)
    }
    try {
      await this.syncLocalProvider()
    } catch (error) {
      process.stderr.write(`[codeon-engine] local provider sync failed: ${errorMessage(error)}\n`)
    }
    this.sdk = await Codeon.create({
      database: { path: this.paths.dbPath },
      config: { directory: this.paths.configDir },
      app: { name: 'Codeon', version: '0.1.0' },
      log: {
        level: 'warn',
        emit: (entry: any) => {
          process.stderr.write(`[engine] ${entry.level} ${entry.message}\n`)
        },
      },
    })
    // The catalog can finish loading after the SDK starts. Sync again now that it exists
    // so the local models and their variants are always present in the first catalog.
    try {
      await this.syncLocalProvider()
    } catch (error) {
      process.stderr.write(`[codeon-engine] local provider sync failed: ${errorMessage(error)}\n`)
    }
    this.startEvents()
  }

  private startEvents(): void {
    const controller = this.eventAbort
    const iterator = this.sdk.events.subscribe({ signal: controller.signal })[Symbol.asyncIterator]()
    void (async () => {
      try {
        while (!this.closed && !controller.signal.aborted) {
          const next = await iterator.next()
          if (next.done) break
          if (next.value) this.handleEvent(next.value as any)
        }
      } catch (error) {
        if (!this.closed && !controller.signal.aborted) {
          process.stderr.write(`[codeon-engine] event stream ended: ${errorMessage(error)}\n`)
        }
      }
    })()
  }

  private emit(event: string, data: any): void {
    this.send({ type: 'event', event, data })
  }

  private handleEvent(event: any): void {
    const type = String(event?.type ?? '')
    const data = event?.data ?? {}

    switch (type) {
      case 'server.connected':
        this.connected = true
        this.emit('engine.connected', {})
        return
      case 'session.text.delta':
        this.emit('session.text.delta', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          ordinal: data.ordinal,
          delta: data.delta,
        })
        return
      case 'session.text.ended':
        this.emit('session.text.ended', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          ordinal: data.ordinal,
          text: data.text,
        })
        return
      case 'session.reasoning.delta':
        this.emit('session.reasoning.delta', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          ordinal: data.ordinal,
          delta: data.delta,
        })
        return
      case 'session.reasoning.ended':
        this.emit('session.reasoning.ended', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          ordinal: data.ordinal,
          text: data.text,
        })
        return
      case 'session.tool.input.started':
        this.emit('session.tool.input.started', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          name: data.name,
        })
        return
      case 'session.tool.input.delta':
        this.emit('session.tool.input.delta', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          delta: data.delta,
        })
        return
      case 'session.tool.input.ended':
        this.emit('session.tool.input.ended', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          text: data.text,
        })
        return
      case 'session.tool.called':
        this.emit('session.tool.called', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          name: data.name,
          input: data.input,
          executed: data.executed,
        })
        return
      case 'session.tool.progress':
        this.emit('session.tool.progress', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          metadata: data.metadata,
        })
        return
      case 'session.tool.success':
        this.emit('session.tool.success', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          content: data.content,
          metadata: data.metadata,
          executed: data.executed,
        })
        return
      case 'session.tool.failed':
        this.emit('session.tool.failed', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          toolCallID: data.id,
          error: sanitizeError(data.error),
          content: data.content,
          metadata: data.metadata,
          executed: data.executed,
        })
        return
      case 'session.step.started': {
        const stepModel = normalizeModelRef(data.model)
        const receipt = this.sessionReceipts.get(String(data.sessionID ?? ''))
        const matched = receipt && (!stepModel || sameModelIdentity(receipt.resolved, stepModel))
        this.emit('session.step.started', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          agent: data.agent,
          model: data.model,
          ...(matched ? { receipt: receiptMeta(receipt) } : {}),
        })
        return
      }
      case 'session.step.failed':
        this.emit('session.step.failed', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          error: sanitizeError(data.error),
        })
        return
      case 'session.step.ended':
        this.emit('session.step.ended', {
          sessionID: data.sessionID,
          messageID: data.assistantMessageID,
          finish: data.finish,
          tokens: data.tokens,
          cost: data.cost,
        })
        return
      case 'session.execution.started':
        this.activeSessions.add(String(data.sessionID ?? ''))
        this.emit('session.execution.started', { sessionID: data.sessionID })
        return
      case 'session.execution.succeeded':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.execution.succeeded', { sessionID: data.sessionID })
        this.emit('session.idle', { sessionID: data.sessionID, outcome: 'succeeded' })
        return
      case 'session.execution.failed':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.execution.failed', {
          sessionID: data.sessionID,
          error: sanitizeError(data.error),
        })
        this.emit('session.idle', { sessionID: data.sessionID, outcome: 'failed' })
        return
      case 'session.execution.interrupted':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.execution.interrupted', { sessionID: data.sessionID })
        this.emit('session.idle', { sessionID: data.sessionID, outcome: 'interrupted' })
        return
      case 'session.status':
        this.emit('session.status', { sessionID: data.sessionID, status: data.status })
        return
      case 'session.idle':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.idle', { sessionID: data.sessionID })
        return
      case 'session.created':
        this.emit('session.created', {
          sessionID: data.sessionID,
          title: data.title,
          directory: data.location?.directory,
        })
        return
      case 'session.renamed':
        this.emit('session.renamed', { sessionID: data.sessionID, title: data.title })
        return
      case 'session.model.selected':
        this.emit('session.model.selected', { sessionID: data.sessionID, model: data.model })
        return
      case 'session.agent.selected':
        this.emit('session.agent.selected', { sessionID: data.sessionID, agent: data.agent })
        return
      case 'session.deleted':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.deleted', { sessionID: data.sessionID })
        return
      case 'session.retry.scheduled':
        this.emit('session.retry.scheduled', {
          sessionID: data.sessionID,
          attempt: data.attempt,
          at: data.at,
          error: sanitizeError(data.error),
        })
        return
      case 'session.compaction.started':
        this.emit('session.compaction.started', { sessionID: data.sessionID, reason: data.reason })
        return
      case 'session.compaction.ended':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.compaction.ended', { sessionID: data.sessionID, summary: data.summary })
        return
      case 'session.compaction.failed':
        this.activeSessions.delete(String(data.sessionID ?? ''))
        this.emit('session.compaction.failed', {
          sessionID: data.sessionID,
          error: sanitizeError(data.error),
        })
        return
      case 'permission.asked':
        this.emit('permission.asked', { request: data })
        return
      case 'permission.replied':
        this.emit('permission.replied', {
          sessionID: data.sessionID,
          requestID: data.requestID,
          reply: data.reply,
        })
        return
      default:
        return
    }
  }

  private currentLocation(): string {
    if (this.settings.lastProject && isDirectory(this.settings.lastProject)) {
      return this.settings.lastProject
    }
    return this.paths.workspaceDir
  }

  private async ensureLocation(dir: string): Promise<void> {
    const key = path.resolve(dir)
    const existing = this.locationCache.get(key)
    if (existing) return existing

    const promise = (async () => {
      const loc = { location: { directory: key } }
      try {
        const changed = this.syncConfigFiles(key)
        if (changed) {
          try {
            await this.sdk.location.reload()
          } catch {
            // first load may not have a cached location to reload
          }
        }
      } catch {
        // Config sync is best effort before location boot.
      }
      try {
        await this.sdk.location.get(loc)
      } catch (error) {
        process.stderr.write(`[codeon-engine] location boot: ${errorMessage(error)}\n`)
      }
      const deadline = Date.now() + 20_000
      let baseReadyAt: number | undefined
      let baseErrorAt: number | undefined
      while (Date.now() < deadline) {
        const [agentsRes, integrationsRes, modelsRes] = await Promise.allSettled([
          this.sdk.agent.list(loc),
          this.sdk.integration.list(loc),
          this.sdk.model.list(loc),
        ])
        const agents = agentsRes.status === 'fulfilled' ? ((agentsRes.value as any)?.data ?? []) : []
        const integrations =
          integrationsRes.status === 'fulfilled' ? ((integrationsRes.value as any)?.data ?? []) : []
        const models = modelsRes.status === 'fulfilled' ? ((modelsRes.value as any)?.data ?? []) : []
        const baseReady = agents.length > 0 && integrations.length > 0
        if (baseReady && models.length > 0) {
          // Config plugins and provider transforms settle just after the catalog appears.
          await sleep(350)
          return
        }
        if (baseReady) {
          // A fresh profile has no configured provider models, or the provider catalog is
          // temporarily unavailable. Do not wait the full timeout once the base catalog is ready.
          baseReadyAt ??= Date.now()
          if (Date.now() - baseReadyAt >= 1_500) return
        }
        if (agentsRes.status === 'rejected' || integrationsRes.status === 'rejected') {
          // Let the snapshot report a catalog error instead of holding startup for 20 seconds.
          baseErrorAt ??= Date.now()
          if (Date.now() - baseErrorAt >= 1_500) return
        }
        await sleep(250)
      }
    })()

    this.locationCache.set(key, promise)
    try {
      await promise
    } catch (error) {
      this.locationCache.delete(key)
      throw error
    }
  }

  private async reloadLocation(): Promise<void> {
    try {
      await this.sdk.location.reload()
    } catch {
      // reload is best effort
    }
    this.locationCache.clear()
    await this.ensureLocation(this.currentLocation())
  }

  private catalogErrorText(reason: unknown): string {
    const text = sanitizeText(errorMessage(reason))
    return text ? text.slice(0, 300) : 'Could not load models.'
  }

  private async catalog(dir: string): Promise<CatalogResult> {
    await this.ensureLocation(dir)
    const loc = { location: { directory: dir } }
    const [modelsRes, providersRes, integrationsRes, defaultRes, commandsRes] = await Promise.allSettled([
      this.sdk.model.list(loc),
      this.sdk.provider.list(loc),
      this.sdk.integration.list(loc),
      this.sdk.model.default(loc),
      this.sdk.command.list(loc),
    ])
    const cached = this.catalogCache.get(pathKey(dir))
    const failure =
      modelsRes.status === 'rejected'
        ? this.catalogErrorText(modelsRes.reason)
        : providersRes.status === 'rejected'
          ? this.catalogErrorText(providersRes.reason)
          : integrationsRes.status === 'rejected'
            ? this.catalogErrorText(integrationsRes.reason)
            : null
    if (failure && cached) {
      return { ...cached, catalogStatus: 'error', catalogError: failure }
    }

    const modelsData = modelsRes.status === 'fulfilled' ? (modelsRes.value as any)?.data : null
    const providersData = providersRes.status === 'fulfilled' ? (providersRes.value as any)?.data : null
    const integrationsData = integrationsRes.status === 'fulfilled' ? (integrationsRes.value as any)?.data : null
    const defaultData = defaultRes.status === 'fulfilled' ? (defaultRes.value as any)?.data : null
    const commandsData = commandsRes.status === 'fulfilled' ? (commandsRes.value as any)?.data : null
    const rawModels = (Array.isArray(modelsData) ? modelsData : []) as any[]
    const providers = (Array.isArray(providersData) ? providersData : []) as any[]
    const integrations = (Array.isArray(integrationsData) ? integrationsData : []) as any[]
    const providerMap = new Map(providers.map((provider) => [provider.id, provider]))
    const localInfo = new Map<string, { quantization: string | null; sizeBytes: number; paramsB: number | null }>()
    if (rawModels.some((model) => model?.providerID === LOCAL_MODELS_PROVIDER_ID)) {
      try {
        await this.ensureLocalInitialized()
        for (const info of await this.localModels.scanModels())
          localInfo.set(info.id, { quantization: info.quantization, sizeBytes: info.sizeBytes, paramsB: info.paramsB })
      } catch {
        // The model list still works without local file details.
      }
    }
    const models = rawModels
      .filter((model) => model.enabled !== false)
      .map((model) => {
        const provider = providerMap.get(model.providerID)
        const baseURL = typeof provider?.settings?.baseURL === 'string' ? provider.settings.baseURL : ''
        const isLocal =
          LOCAL_PROVIDERS.some((item) => item.id === model.providerID) ||
          /localhost|127\.0\.0\.1/.test(baseURL)
        const variants = (model.variants ?? []).map((variant: any) => String(variant.id))
        const providerID = String(model.providerID)
        const custom = providerID.startsWith(CUSTOM_PROVIDER_PREFIX)
        const local = providerID === LOCAL_MODELS_PROVIDER_ID ? localInfo.get(String(model.id)) : undefined
        return {
          providerID,
          id: String(model.id),
          name: sanitizeLabel(String(model.name || model.id)),
          providerName: sanitizeLabel(String(provider?.name || model.providerID)),
          variants,
          defaultVariant: model.experimental?.defaultVariant ?? null,
          context: model.limit?.context ?? null,
          output: model.limit?.output ?? null,
          reasoning: variants.length > 0,
          isLocal,
          local: isLocal,
          sizeBytes: local?.sizeBytes ?? null,
          paramsB: local?.paramsB ?? null,
          quantization: local?.quantization ?? null,
          lowQuality: Boolean(local && isLowQualityQuant(local.quantization)),
          status: model.status ?? 'active',
          limitPolicy: limitPolicyForProvider(providerID, custom),
        }
      })

    const mappedIntegrations = integrations
      .filter((item) =>
        (item.methods ?? []).some(
          (method: any) => method.type === 'key' || method.type === 'oauth' || method.type === 'external',
        ),
      )
      .map((item) => {
        const priority = POPULAR_INTEGRATIONS.indexOf(item.id)
        const connections = Array.isArray(item.connections) ? item.connections : []
        const problem =
          connections.find((connection: any) => connection?.status)?.status ?? item.experimental?.status ?? null
        return {
          id: String(item.id),
          name: sanitizeIntegrationLabel(String(item.name || item.id)),
          connected: connections.length > 0,
          status: typeof problem?.status === 'string' ? problem.status : null,
          statusMessage: typeof problem?.message === 'string' ? sanitizeText(problem.message) : null,
          methods: (item.methods ?? [])
            .filter(
              (method: any) =>
                method.type === 'key' || method.type === 'oauth' || method.type === 'external',
            )
            .map((method: any) => ({
              type: String(method.type),
              id: method.id ? String(method.id) : null,
              label: sanitizeIntegrationLabel(
                String(
                  method.label || (method.type === 'key' ? 'API key' : method.type === 'oauth' ? 'Sign in' : 'Connect'),
                ),
              ),
              form: sanitizeForm(method.form),
            })),
          priority: priority === -1 ? 999 : priority,
        }
      })
      .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))

    const mappedProviders = providers.map((provider) => {
      const baseURL = typeof provider.settings?.baseURL === 'string' ? provider.settings.baseURL : ''
      const isLocal =
        LOCAL_PROVIDERS.some((item) => item.id === provider.id) ||
        /localhost|127\.0\.0\.1/.test(baseURL)
      const custom = String(provider.id).startsWith(CUSTOM_PROVIDER_PREFIX)
      return {
        id: String(provider.id),
        name: sanitizeLabel(String(provider.name || provider.id)),
        activation: String(provider.activation ?? 'auto'),
        isLocal,
        custom,
        modelCount: models.filter((model) => model.providerID === provider.id).length,
        limitPolicy: limitPolicyForProvider(String(provider.id), custom),
      }
    })

    const localRuntimes = LOCAL_PROVIDERS.map((item) => {
      const provider = providers.find((candidate) => candidate.id === item.id)
      const modelCount = models.filter((model) => model.providerID === item.id).length
      const endpoint =
        typeof provider?.settings?.baseURL === 'string' && provider.settings.baseURL
          ? provider.settings.baseURL
          : item.endpoint
      return {
        id: item.id,
        name: item.name,
        endpoint,
        detected: modelCount > 0,
        modelCount,
      }
    })

    const rawDefault = defaultData
    const defaultModel = rawDefault
      ? normalizeModelRef({ providerID: rawDefault.providerID, id: rawDefault.id, variant: rawDefault.variant })
      : null
    const defaultAvailable =
      defaultModel &&
      models.some((model) => model.providerID === defaultModel.providerID && model.id === defaultModel.id)
        ? defaultModel
        : null

    const commands = (Array.isArray(commandsData) ? commandsData : [])
      .filter((command) => command && typeof command.name === 'string' && command.name.trim())
      .map((command) => ({
        name: command.name.trim().replace(/^\//, ''),
        description: sanitizeText(String(command.description ?? '')),
      }))
      .filter((command) => command.name && !command.name.includes(':'))
      .sort((a, b) => a.name.localeCompare(b.name))

    const catalog: CatalogData = {
      models,
      providers: mappedProviders,
      integrations: mappedIntegrations,
      localRuntimes,
      defaultModel: defaultAvailable,
      commands,
    }
    if (!failure) this.catalogCache.set(pathKey(dir), catalog)
    return {
      ...catalog,
      catalogStatus: failure ? 'error' : 'ready',
      catalogError: failure,
    }
  }

  private applySelectionDecision(
    decision: ReturnType<typeof reconcileModelSelection>,
    previousSaved: ModelRef | null,
  ): void {
    if (!decision.changed) return
    this.settings.selectedModel = decision.selectedModel
    this.saveSettings()
    if (!decision.selectedModel) return
    if (
      previousSaved &&
      previousSaved.providerID === decision.selectedModel.providerID &&
      previousSaved.id === decision.selectedModel.id &&
      (previousSaved.variant ?? '') === (decision.selectedModel.variant ?? '')
    ) {
      return
    }
    const receipt =
      decision.selectedModel.providerID === LOCAL_MODELS_PROVIDER_ID
        ? null
        : providerReceipt(decision.selectedModel, decision.selectedModel)
    if (receipt) this.globalReceipt = receipt
    this.emit('model.confirmed', {
      sessionID: null,
      model: decision.selectedModel,
      previous: previousSaved,
      contextReset: false,
      ...(receipt ? { receipt } : {}),
    })
  }

  private reconcileSelection(
    models: Array<{ providerID: string; id: string; variants: string[]; defaultVariant: string | null }>,
    defaultModel: ModelRef | null,
    catalogStatus: CatalogStatus,
    options: { preferredProviderID?: string | null; allowAutoSelect?: boolean } = {},
  ) {
    const previousSaved = normalizeModelRef(this.settings.selectedModel)
    const decision = reconcileModelSelection({
      models,
      defaultModel,
      savedModel: previousSaved,
      catalogStatus,
      preferredProviderID: options.preferredProviderID,
      allowAutoSelect: options.allowAutoSelect,
    })
    this.applySelectionDecision(decision, previousSaved)
    return decision
  }

  private async listSessions(search?: string, directory?: string) {
    const result = await this.sdk.session
      .list({
        limit: 60,
        order: 'desc',
        search: search?.trim() || undefined,
        ...(directory ? { directory } : {}),
      })
      .catch(() => ({ data: [] as any[] }))
    return ((result.data ?? []) as any[]).map(mapSession)
  }

  private async listProjects() {
    const hidden = new Set(this.settings.hiddenProjects.map(pathKey))
    const recent = this.settings.recentProjects
      .filter((dir) => isDirectory(dir) && !hidden.has(pathKey(dir)))
      .map((dir) => ({ path: dir, name: path.basename(dir), lastOpened: null as number | null }))
    const known = await this.sdk.project
      .list()
      .then((items: any[]) => (items ?? []) as any[])
      .catch(() => [] as any[])
    const seen = new Set(recent.map((item) => pathKey(item.path)))
    const ignored = new Set(
      [this.paths.workspaceDir, this.paths.engineDir, this.paths.dataDir].map(pathKey),
    )
    for (const project of known) {
      const dir = String(project?.canonical ?? '')
      if (!dir || !isDirectory(dir)) continue
      const key = pathKey(dir)
      if (ignored.has(key) || hidden.has(key) || seen.has(key)) continue
      seen.add(key)
      recent.push({
        path: dir,
        name: String(project?.name || path.basename(dir)),
        lastOpened: Number(project?.time?.updated ?? project?.time?.created ?? 0) || null,
      })
    }
    return recent
  }

  private async snapshot(dir: string, options: { preferredProviderID?: string | null } = {}) {
    const location = path.resolve(dir)
    const generation = this.selectionGeneration
    const [catalog, sessions, projects] = await Promise.all([
      this.catalog(location),
      this.listSessions(),
      this.listProjects(),
    ])
    const allowAutoSelect =
      this.selectionGeneration === generation || Boolean(normalizeModelRef(this.settings.selectedModel))
    const decision = this.reconcileSelection(
      catalog.models,
      catalog.defaultModel,
      catalog.catalogStatus,
      { preferredProviderID: options.preferredProviderID, allowAutoSelect },
    )
    const notice = takeStartupNotice()
    return {
      ...(notice ? { notice } : {}),
      location,
      project: { path: location, name: path.basename(location) },
      settings: { ...this.settings, selectedModel: decision.selectedModel },
      selectionStatus: decision.selectionStatus,
      projects,
      sessions,
      ...catalog,
      engine: {
        connected: this.connected,
        dataDir: this.paths.dataDir,
        workspaceDir: this.paths.workspaceDir,
        configDir: this.paths.configDir,
        version: '0.1.0',
      },
    }
  }

  private async openProject(dir: string) {
    const resolved = path.resolve(dir)
    if (!isDirectory(resolved)) {
      throw new Error('That folder does not exist or is not a directory.')
    }
    const key = pathKey(resolved)
    this.settings.lastProject = resolved
    this.settings.hiddenProjects = this.settings.hiddenProjects.filter((item) => pathKey(item) !== key)
    this.settings.recentProjects = [
      resolved,
      ...this.settings.recentProjects.filter((item) => pathKey(item) !== key),
    ].slice(0, 12)
    this.saveSettings()
    return this.snapshot(resolved)
  }

  private async createProject(params: Record<string, any>) {
    const name = String(params.name ?? '').trim()
    if (!name || name === '.' || name === '..') throw new Error('Enter a project folder name.')
    if (/[\\/:*?"<>|]/.test(name) || /[. ]$/.test(name) || /[\u0000-\u001f]/.test(name)) {
      throw new Error('Folder names cannot contain \\ / : * ? " < > | or end with a dot or space.')
    }
    const parentRaw = typeof params.parent === 'string' ? params.parent.trim() : ''
    const parent = parentRaw
      ? path.isAbsolute(parentRaw)
        ? path.resolve(parentRaw)
        : path.resolve(homedir(), parentRaw)
      : homedir()
    if (!isDirectory(parent)) throw new Error('Choose an existing folder for the new project.')
    const template = normalizeProjectTemplate(params.template)
    const target = path.join(parent, name)
    if (existsSync(target)) throw new Error('A folder with that name already exists in this location.')
    mkdirSync(target, { recursive: true })
    for (const [relative, content] of Object.entries(projectTemplateFiles(template))) {
      const file = path.join(target, relative)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, content, 'utf8')
    }
    return this.openProject(target)
  }

  private async listJobs(params: Record<string, any>) {
    const sessionID = typeof params.sessionID === 'string' && params.sessionID ? params.sessionID : undefined
    const status =
      params.status === 'completed' || params.status === 'error' || params.status === 'cancelled'
        ? params.status
        : 'running'
    const raw: any = await this.sdk.experimental.job
      .list({ status, ...(sessionID ? { sessionID, descendants: true } : {}) })
      .catch((error: any) => {
        throw new Error(error?.message || 'Could not load background jobs.')
      })
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : []
    return {
      jobs: list.map((job: any) => {
        const base = {
          id: String(job?.id ?? ''),
          kind: String(job?.kind ?? ''),
          status: String(job?.status ?? 'running'),
          sessionID: String(job?.sessionID ?? ''),
          startedAt: Number(job?.time?.started ?? 0),
          ...(job?.time?.completed ? { completedAt: Number(job.time.completed) } : {}),
        }
        if (job?.kind === 'shell') {
          return {
            ...base,
            label: String(job.command ?? job.title ?? 'Shell command'),
            command: String(job.command ?? ''),
            persistent: job.persistent === true,
          }
        }
        if (job?.kind === 'subagent') {
          return {
            ...base,
            label: String(job.description ?? job.title ?? 'Subagent task'),
            agent: String(job.agent ?? ''),
            description: String(job.description ?? ''),
            childSessionID: String(job.childSessionID ?? ''),
          }
        }
        if (job?.kind === 'image' || job?.kind === 'video') {
          return {
            ...base,
            label: String(job.title ?? job.path ?? `${job.kind} job`),
            path: String(job.path ?? ''),
          }
        }
        return { ...base, label: String(job?.title ?? 'Code mode script') }
      }),
    }
  }

  private async cancelJob(params: Record<string, any>) {
    const id = String(params.id ?? '').trim()
    if (!id) throw new Error('Choose a background job to cancel.')
    try {
      await this.sdk.experimental.job.cancel({ id })
    } catch (error: any) {
      throw new Error(error?.message || 'Could not cancel that background job.')
    }
    return { ok: true, id }
  }

  private async removeProject(params: Record<string, any>) {
    const raw = String(params.path ?? '').trim()
    if (!raw) throw new Error('Choose a project first.')
    const target = path.resolve(raw)
    const key = pathKey(target)
    this.settings.recentProjects = this.settings.recentProjects.filter((item) => pathKey(item) !== key)
    if (!this.settings.hiddenProjects.some((item) => pathKey(item) === key)) {
      this.settings.hiddenProjects = [...this.settings.hiddenProjects, target].slice(-100)
    }
    if (this.settings.lastProject && pathKey(this.settings.lastProject) === key) {
      this.settings.lastProject = null
    }
    this.saveSettings()
    return this.snapshot(this.currentLocation())
  }

  private async createSession(params: Record<string, any>) {
    const dir = path.resolve(params.directory || this.currentLocation())
    if (!isDirectory(dir)) throw new Error('Choose a project folder first.')
    await this.ensureLocation(dir)
    const mode: ApprovalMode =
      params.approvalMode === 'auto' || params.approvalMode === 'plan' || params.approvalMode === 'ask'
        ? params.approvalMode
        : this.settings.approvalMode
    const catalog = await this.catalog(dir)
    const selection = this.reconcileSelection(catalog.models, catalog.defaultModel, catalog.catalogStatus)
    const rawModel =
      (await this.normalizeLocalModelRef(normalizeModelRef(params.model))) ??
      selection.selectedModel ??
      null
    if (!rawModel) {
      throw new Error('Choose a model first. Connect a provider or download a local model.')
    }
    const model = await this.resolveAvailableModel(dir, rawModel)
    const receipt = await this.ensureLocalModelReady(model)
    const agent = mode === 'plan' ? 'plan' : String(params.agent || 'build')
    const created = await this.sdk.session.create({
      location: { directory: dir },
      model,
      agent,
      permissions: rulesetFor(mode),
      ...(typeof params.title === 'string' && params.title.trim() ? { title: params.title.trim() } : {}),
    })
    const sessionID = String((created as any)?.id ?? '')
    if (sessionID) {
      this.sessionModels.set(sessionID, model)
      this.sessionReceipts.set(sessionID, receipt)
      this.routingLog.write({
        event: 'session.created',
        sessionID,
        requested: rawModel,
        resolved: model,
        receipt,
      })
    }
    return { session: mapSession(created), receipt }
  }

  private async promptSession(params: Record<string, any>) {
    const sessionID = String(params.sessionID ?? '')
    const text = String(params.text ?? '')
    if (!sessionID) throw new Error('Missing session.')
    const files = Array.isArray(params.files)
      ? params.files
          .filter((file: any) => file && typeof file.path === 'string' && file.path.trim())
          .map((file: any) => ({
            uri: pathToFileURL(path.resolve(file.path)).href,
            name: typeof file.name === 'string' && file.name.trim() ? file.name : path.basename(file.path),
          }))
      : []
    if (!text.trim() && files.length === 0) throw new Error('Write a message or attach a file first.')
    return this.withModelLock(async () => {
      const explicit = normalizeModelRef(params.model)
      const session = await this.sdk.session.get({ sessionID })
      const dir = String((session as any)?.location?.directory || this.currentLocation())
      const active = normalizeModelRef((session as any)?.model)
      let target: ModelRef | null = null
      let receipt: RuntimeReceipt | null = null
      if (explicit) {
        if (!active || !sameModelRef(active, explicit)) {
          const switched = await this.switchModelForSessionUnlocked(sessionID, explicit)
          target = switched.model
          receipt = switched.receipt
        } else {
          target = await this.resolveAvailableModel(dir, (await this.normalizeLocalModelRef(explicit))!)
          receipt = await this.ensureLocalModelReady(target)
          receipt = { ...receipt, requested: explicit, resolved: target }
        }
      } else {
        if (!active) throw new Error('Choose a model for this chat before sending a message.')
        target = await this.resolveAvailableModel(dir, (await this.normalizeLocalModelRef(active))!)
        receipt = await this.ensureLocalModelReady(target)
        receipt = { ...receipt, requested: active, resolved: target }
      }
      if (!target || !receipt) throw new Error('Choose a model first.')
      this.sessionModels.set(sessionID, target)
      this.sessionReceipts.set(sessionID, receipt)
      if (!this.switching.has(sessionID)) {
        this.settings.selectedModel = target
        this.saveSettings()
      }
      this.routingLog.write({
        event: 'prompt.routed',
        sessionID,
        requested: explicit ?? active,
        resolved: target,
        receipt,
        previous: active,
      })
      this.activeSessions.add(sessionID)
      try {
        const result = await this.sdk.session.prompt({
          sessionID,
          text,
          ...(files.length > 0 ? { files } : {}),
        })
        return { result }
      } catch (error) {
        this.activeSessions.delete(sessionID)
        throw error
      }
    })
  }

  private async commandSession(params: Record<string, any>) {
    const sessionID = String(params.sessionID ?? '')
    const name = String(params.name ?? '').replace(/^\//, '')
    const text = String(params.text ?? '')
    if (!sessionID) throw new Error('Missing session.')
    if (!name) throw new Error('Choose a command first.')
    return this.withModelLock(async () => {
      const session = await this.sdk.session.get({ sessionID })
      const active = normalizeModelRef((session as any)?.model)
      if (!active) throw new Error('Choose a model for this chat before running a command.')
      const dir = String((session as any)?.location?.directory || this.currentLocation())
      const target = await this.resolveAvailableModel(dir, (await this.normalizeLocalModelRef(active))!)
      const receipt = await this.ensureLocalModelReady(target)
      this.sessionModels.set(sessionID, target)
      this.sessionReceipts.set(sessionID, receipt)
      const files = Array.isArray(params.files)
        ? params.files
            .filter((file: any) => file && typeof file.path === 'string')
            .map((file: any) => ({
              uri: pathToFileURL(path.resolve(file.path)).href,
              name: typeof file.name === 'string' ? file.name : path.basename(file.path),
            }))
        : []
      this.activeSessions.add(sessionID)
      try {
        await this.sdk.session.command({
          sessionID,
          name,
          text,
          ...(files.length > 0 ? { files } : {}),
        })
        return { ok: true }
      } catch (error) {
        this.activeSessions.delete(sessionID)
        throw error
      }
    })
  }

  private async compactSession(params: Record<string, any>) {
    const sessionID = String(params.sessionID ?? '')
    if (!sessionID) throw new Error('Missing session.')
    this.activeSessions.add(sessionID)
    try {
      const result = await this.sdk.session.compact({ sessionID })
      return { ok: true, result }
    } catch (error) {
      this.activeSessions.delete(sessionID)
      throw error
    }
  }

  /**
   * Recreate the embedded host so local runtime discovery runs immediately.
   * This lets "Check again" / "Refresh models" find a runtime started after
   * Codeon opened, instead of waiting for the host's 30 second poll.
   */
  private async refreshRuntime() {
    const location = this.currentLocation()
    if (this.activeSessions.size === 0) {
      this.closed = true
      this.eventAbort.abort()
      const previous = this.sdk
      this.locationCache.clear()
      try {
        await previous.close()
      } catch {
        // already closed
      }
      await this.start()
      await this.ensureLocation(location)
      await this.waitForLocalModels(location)
    } else {
      await this.reloadLocation()
    }
    return this.snapshot(location)
  }

  /** Local runtime discovery starts in the background; give it a moment to answer. */
  private async waitForLocalModels(dir: string, timeoutMs = 6000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const result = await this.sdk.model.list({ location: { directory: dir } })
        const models = (result.data ?? []) as any[]
        if (models.some((model) => LOCAL_PROVIDERS.some((item) => item.id === model.providerID))) return
      } catch {
        // location services are still starting
      }
      await sleep(150)
    }
  }

  private async sessionMessages(params: Record<string, any>) {
    const sessionID = String(params.sessionID ?? '')
    if (!sessionID) throw new Error('Missing session.')
    const [raw, session, permissions] = await Promise.all([
      this.sdk.message.list({ sessionID, limit: 200, order: 'asc' }),
      this.sdk.session.get({ sessionID }),
      this.sdk.permission.list({ sessionID }).catch(() => [] as any[]),
    ])
    const mapped = mapMessages((raw.data ?? []) as any[])
    const receipt = this.sessionReceipts.get(sessionID)
    if (receipt) {
      for (const message of mapped) {
        if (
          message.role === 'assistant' &&
          message.model === `${receipt.resolved.providerID}/${receipt.resolved.id}`
        ) {
          message.receipt = receiptMeta(receipt)
        }
      }
    }
    return {
      messages: mapped,
      session: mapSession(session),
      permissions: (permissions ?? []) as any[],
      ...(receipt ? { receipt } : {}),
    }
  }

  private async connectKey(params: Record<string, any>) {
    const integrationID = String(params.integrationID ?? '')
    const key = String(params.key ?? '').trim()
    if (!integrationID) throw new Error('Choose a provider.')
    if (!key) throw new Error('Enter an API key.')
    const location = { directory: this.currentLocation() }
    const integrations = await this.sdk.integration.list({ location }).catch(() => ({ data: [] as any[] }))
    const integration = ((integrations.data ?? []) as any[]).find((item) => item.id === integrationID)
    const keyMethod = integration?.methods?.find((method: any) => method.type === 'key')
    const answer = buildAnswer(keyMethod, params.answer)
    await this.sdk.integration.connect.key({
      integrationID,
      key,
      ...(typeof params.label === 'string' && params.label.trim() ? { label: params.label.trim() } : {}),
      ...(answer ? { answer } : {}),
      location,
    })
    return this.finishProviderConnection(integrationID, 8000)
  }

  private async oauthStart(params: Record<string, any>) {
    const integrationID = String(params.integrationID ?? '')
    const methodID = String(params.methodID ?? '')
    if (!integrationID || !methodID) throw new Error('Choose a sign-in method.')
    const location = { directory: this.currentLocation() }
    const integrations = await this.sdk.integration.list({ location }).catch(() => ({ data: [] as any[] }))
    const integration = ((integrations.data ?? []) as any[]).find((item) => item.id === integrationID)
    const method = integration?.methods?.find((item: any) => item.type === 'oauth' && item.id === methodID)
    const answer = buildAnswer(method, params.answer)
    const result = await this.sdk.integration.oauth.connect({
      integrationID,
      methodID,
      ...(typeof params.label === 'string' && params.label.trim() ? { label: params.label.trim() } : {}),
      ...(answer ? { answer } : {}),
      location,
    })
    return { attempt: sanitizeOAuthAttempt(result.data) }
  }

  private async oauthStatus(params: Record<string, any>) {
    const integrationID = String(params.integrationID ?? '')
    const result = await this.sdk.integration.oauth.status({
      integrationID,
      attemptID: String(params.attemptID ?? ''),
      location: { directory: this.currentLocation() },
    })
    const status = result.data
    if (integrationID && status && typeof status === 'object' && (status as any).status === 'complete') {
      await this.finishProviderConnection(integrationID, 6000)
    }
    return {
      status:
        status && typeof status === 'object'
          ? {
              ...status,
              ...(typeof status.message === 'string' && status.message.trim()
                ? { message: sanitizeText(status.message) }
                : {}),
            }
          : status,
    }
  }

  private async oauthComplete(params: Record<string, any>) {
    const integrationID = String(params.integrationID ?? '')
    await this.sdk.integration.oauth.complete({
      integrationID,
      attemptID: String(params.attemptID ?? ''),
      ...(typeof params.code === 'string' && params.code.trim() ? { code: params.code.trim() } : {}),
      location: { directory: this.currentLocation() },
    })
    return this.finishProviderConnection(integrationID, 8000)
  }

  private async oauthCancel(params: Record<string, any>) {
    await this.sdk.integration.oauth.cancel({
      integrationID: String(params.integrationID ?? ''),
      attemptID: String(params.attemptID ?? ''),
      location: { directory: this.currentLocation() },
    })
    return { ok: true }
  }

  /** Old builds listed low/medium/high variants for local models. Map stale variants to the default (thinking off). */
  private async normalizeLocalModelRef(model: ModelRef | null): Promise<ModelRef | null> {
    if (!model || model.providerID !== LOCAL_MODELS_PROVIDER_ID || !model.variant) return model
    let info: LocalModelInfo | null = null
    try {
      await this.ensureLocalInitialized()
      info = await this.localModels.findModel(model.id)
    } catch {
      info = null
    }
    if (!info) return model
    if (localModelProfile(info).variantIds.includes(model.variant)) return model
    return { providerID: model.providerID, id: model.id }
  }

  private async resolveAvailableModel(dir: string, candidate: ModelRef): Promise<ModelRef> {
    if (candidate.providerID === LOCAL_MODELS_PROVIDER_ID) {
      await this.ensureLocalInitialized()
      await this.syncLocalProvider()
    }
    const catalog = await this.catalog(dir)
    const match = catalog.models.find(
      (model) => model.providerID === candidate.providerID && model.id === candidate.id,
    )
    if (!match) {
      throw new Error(
        `${candidate.providerID}/${candidate.id} is not available. Check the provider connection or choose another model.`,
      )
    }
    let variant = candidate.variant
    if (variant && !match.variants.includes(variant)) {
      if (match.defaultVariant && match.variants.includes(match.defaultVariant)) variant = match.defaultVariant
      else variant = undefined
    }
    return variant
      ? { providerID: match.providerID, id: match.id, variant }
      : { providerID: match.providerID, id: match.id }
  }

  private async applySessionModel(sessionID: string, model: ModelRef): Promise<void> {
    await this.sdk.session.switchModel({ sessionID, model })
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const session = await this.sdk.session.get({ sessionID })
      const current = normalizeModelRef((session as any)?.model)
      if (current && sameModelRef(current, model)) return
      await sleep(50)
    }
    throw new Error(`Could not switch this chat to ${model.providerID}/${model.id}.`)
  }

  private async switchModelForSession(
    sessionID: string,
    rawModel: ModelRef | null,
    options: { selectGlobal?: boolean } = {},
  ): Promise<{ model: ModelRef; receipt: RuntimeReceipt; previous: ModelRef | null; contextReset: boolean }> {
    return this.withModelLock(() => this.switchModelForSessionUnlocked(sessionID, rawModel, options))
  }

  private async switchModelForSessionUnlocked(
    sessionID: string,
    rawModel: ModelRef | null,
    options: { selectGlobal?: boolean } = {},
  ): Promise<{ model: ModelRef; receipt: RuntimeReceipt; previous: ModelRef | null; contextReset: boolean }> {
    if (!sessionID) throw new Error('Missing session.')
    if (!rawModel) throw new Error('Choose a model first.')
    if (this.switching.has(sessionID)) throw new Error('A model switch is already in progress for this chat.')
    this.switching.add(sessionID)
    this.selectionGeneration++
    try {
      const session = await this.sdk.session.get({ sessionID })
      const dir = String((session as any)?.location?.directory || this.currentLocation())
      const requested = await this.normalizeLocalModelRef(rawModel)
      if (!requested) throw new Error('Choose a model first.')
      const previous = normalizeModelRef((session as any)?.model) ?? this.sessionModels.get(sessionID) ?? null
      const target = await this.resolveAvailableModel(dir, requested)
      if (this.activeSessions.has(sessionID)) {
        this.routingLog.write({
          event: 'switch.interrupt',
          sessionID,
          previous,
          requested: target,
        })
        await this.sdk.session.interrupt({ sessionID }).catch(() => undefined)
        const deadline = Date.now() + 5000
        let stopped = false
        while (Date.now() < deadline) {
          const current = await this.sdk.session.get({ sessionID }).catch(() => null)
          if (!current || (current as any)?.time?.busy !== true) {
            stopped = true
            break
          }
          await sleep(100)
        }
        if (!stopped) {
          throw new Error('The current turn did not stop, so the model was not switched.')
        }
        this.activeSessions.delete(sessionID)
      }
      let receipt = await this.ensureLocalModelReady(target)
      receipt = { ...receipt, requested, resolved: target }
      await this.applySessionModel(sessionID, target)
      const contextReset = Boolean(previous && !sameModelIdentity(previous, target))
      this.sessionModels.set(sessionID, target)
      this.sessionReceipts.set(sessionID, receipt)
      if (options.selectGlobal !== false) {
        this.settings.selectedModel = target
        this.globalReceipt = receipt
        this.saveSettings()
      }
      this.routingLog.write({
        event: 'model.switched',
        sessionID,
        previous,
        requested,
        resolved: target,
        contextReset,
        receipt,
      })
      this.emit('model.confirmed', {
        sessionID,
        model: target,
        previous,
        contextReset,
        receipt,
      })
      return { model: target, receipt, previous, contextReset }
    } catch (error) {
      this.routingLog.write({
        event: 'model.switch.failed',
        sessionID,
        requested: rawModel,
        reason: errorMessage(error),
      })
      throw error
    } finally {
      this.switching.delete(sessionID)
    }
  }

  private async selectGlobalModel(
    rawModel: ModelRef | null,
    options: { auto?: boolean; expectedGeneration?: number } = {},
  ): Promise<{ model: ModelRef; receipt: RuntimeReceipt } | null> {
    if (!rawModel) throw new Error('Choose a model first.')
    if (!options.auto) this.selectionGeneration++
    return this.withModelLock(async () => {
      const selectionUnchanged = () =>
        options.expectedGeneration === undefined ||
        (this.selectionGeneration === options.expectedGeneration && !this.settings.selectedModel)
      if (options.auto && !selectionUnchanged()) return null
      const dir = this.currentLocation()
      const requested = await this.normalizeLocalModelRef(rawModel)
      if (!requested) throw new Error('Choose a model first.')
      const target = await this.resolveAvailableModel(dir, requested)
      let receipt = await this.ensureLocalModelReady(target)
      if (options.auto && !selectionUnchanged()) {
        this.routingLog.write({
          event: 'download.auto-select.skipped',
          requested,
          resolved: target,
          reason: 'A newer model selection was made while the model was loading.',
        })
        return null
      }
      receipt = { ...receipt, requested, resolved: target }
      this.settings.selectedModel = target
      this.globalReceipt = receipt
      this.saveSettings()
      this.routingLog.write({ event: 'model.selected', requested, resolved: target, receipt })
      this.emit('model.confirmed', { sessionID: null, model: target, previous: null, contextReset: false, receipt })
      return { model: target, receipt }
    })
  }

  private async connectExternal(params: Record<string, any>) {
    const integrationID = String(params.integrationID ?? '')
    const methodID = String(params.methodID ?? '')
    if (!integrationID || !methodID) throw new Error('Choose a sign-in method.')
    if (integrationID === 'claude-agent' && !findExecutable(['claude'])) {
      throw new Error('Claude Code is not installed. Install it and run "claude auth login", then connect again.')
    }
    const location = { directory: this.currentLocation() }
    const integrations = await this.sdk.integration.list({ location }).catch(() => ({ data: [] as any[] }))
    const integration = ((integrations.data ?? []) as any[]).find((item) => item.id === integrationID)
    const method = integration?.methods?.find((item: any) => item.type === 'external' && item.id === methodID)
    if (!method) throw new Error('This connection method is not available.')
    const answer = buildAnswer(method, params.answer)
    await this.sdk.integration.connect.external({
      integrationID,
      methodID,
      ...(typeof params.label === 'string' && params.label.trim() ? { label: params.label.trim() } : {}),
      ...(answer ? { answer } : {}),
      location,
    })
    return this.finishProviderConnection(integrationID, integrationID === 'claude-agent' ? 9000 : 4000)
  }

  private async fetchCustomModels(params: Record<string, any>) {
    const rawURL = String(params.baseURL ?? '').trim()
    if (!rawURL) throw new Error('Enter the provider URL first.')
    const base = normalizeBaseURL(rawURL)
    const apiKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : ''
    const root = base.replace(/\/v1$/i, '')
    const candidates = [
      `${base}/models`,
      `${root}/api/v1/models`,
      `${root}/v1/models`,
      `${root}/models`,
    ]
    const ids = new Set<string>()
    for (const candidate of Array.from(new Set(candidates))) {
      try {
        const response = await fetch(candidate, {
          headers: {
            Accept: 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) continue
        const data: any = await response.json()
        const list = Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.models)
            ? data.models
            : Array.isArray(data)
              ? data
              : []
        for (const item of list) {
          const id =
            typeof item === 'string'
              ? item.trim()
              : String(item?.id ?? item?.key ?? item?.name ?? '').trim()
          if (id && id.length <= 200) ids.add(id)
        }
        if (ids.size > 0) break
      } catch {
        // Try the next common model-list path.
      }
    }
    if (ids.size === 0) {
      throw new Error('Could not load models from that URL. Check the URL and API key, or enter model IDs by hand.')
    }
    return { models: Array.from(ids).sort((a, b) => a.localeCompare(b)) }
  }

  private async addCustomProvider(params: Record<string, any>) {
    const name = String(params.name ?? '').trim()
    if (!name) throw new Error('Enter a provider name.')
    if (name.length > 80) throw new Error('Keep the provider name under 80 characters.')
    const baseURL = normalizeBaseURL(String(params.baseURL ?? ''))
    const apiKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : ''
    const rawModels = Array.isArray(params.models)
      ? params.models
      : String(params.models ?? '').split(/[\n,]+/)
    const models = Array.from(
      new Set(rawModels.map((item: unknown) => String(item ?? '').trim()).filter((item: string) => item.length > 0)),
    )
    if (models.length > 300) throw new Error('Add 300 models or fewer.')
    if (models.some((model: string) => model.length > 200 || /\s/.test(model))) {
      throw new Error('Model IDs cannot contain spaces. Put one model ID per line.')
    }
    const config = this.readConfigFile()
    const providers =
      config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
        ? config.providers
        : {}
    const existingId =
      typeof params.id === 'string' &&
      params.id !== LOCAL_MODELS_PROVIDER_ID &&
      /^custom-[a-z0-9-]+$/.test(params.id) &&
      providers[params.id]
        ? params.id
        : ''
    const slug = slugifyProvider(name) || shortHash(name)
    let id = existingId || `${CUSTOM_PROVIDER_PREFIX}${slug}`
    if (!existingId) {
      let suffix = 2
      while (providers[id] || id === LOCAL_MODELS_PROVIDER_ID) {
        id = `${CUSTOM_PROVIDER_PREFIX}${slug}-${suffix++}`
      }
    }
    const modelConfigs: Record<string, any> = {}
    for (const modelID of models) {
      modelConfigs[modelID] = {
        name: prettyModelName(modelID),
        modelID,
        capabilities: { tools: true, input: ['text'], output: ['text'] },
      }
    }
    providers[id] = {
      name,
      package: CUSTOM_PROVIDER_PACKAGE,
      settings: { baseURL, ...(apiKey ? { apiKey } : {}) },
      ...(models.length > 0 ? { models: modelConfigs } : { discovery: { format: 'openai' } }),
    }
    config.providers = providers
    this.writeConfigFile(config)
    return { ...(await this.finishProviderConnection(id, 9000)), providerID: id }
  }

  private async removeCustomProvider(params: Record<string, any>) {
    const id = String(params.id ?? '').trim()
    if (!id.startsWith(CUSTOM_PROVIDER_PREFIX)) throw new Error('Only custom providers can be removed here.')
    if (id === LOCAL_MODELS_PROVIDER_ID) {
      throw new Error('Local Models are managed from Settings → Local Models and cannot be removed here.')
    }
    const config = this.readConfigFile()
    const providers =
      config.providers && typeof config.providers === 'object' && !Array.isArray(config.providers)
        ? config.providers
        : {}
    if (!providers[id]) throw new Error('That custom provider no longer exists.')
    delete providers[id]
    config.providers = providers
    this.writeConfigFile(config)
    if (this.settings.selectedModel?.providerID === id) {
      this.settings.selectedModel = null
      this.saveSettings()
    }
    await this.reloadLocation()
    return { ok: true, ...(await this.snapshot(this.currentLocation())) }
  }

  private skillFileTarget(directory: string, scope: 'user' | 'project', rawID: string) {
    const id = skillSlug(rawID)
    if (!id) throw new Error('Enter a skill name that uses letters, numbers, or dashes.')
    const root = scope === 'project' ? this.projectSkillsDir(directory) : this.userSkillsDir()
    const folder = path.join(root, id)
    const file = path.join(folder, 'SKILL.md')
    const rootKey = pathKey(root)
    const folderKey = pathKey(folder)
    if (folderKey !== pathKey(path.join(root, id)) || !folderKey.startsWith(`${rootKey}/`)) {
      throw new Error('That skill name is not valid.')
    }
    return { id, root, folder, file }
  }

  private async skillsList(params: Record<string, any>): Promise<Record<string, any>> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const changed = this.syncConfigFiles(dir)
    if (changed) {
      this.locationCache.delete(path.resolve(dir))
      try {
        await this.sdk.location.reload()
      } catch {
        // best effort
      }
    }
    await this.ensureLocation(dir)
    const result = await this.sdk.skill.list({ location: { directory: dir } }).catch(() => ({ data: [] as any[] }))
    const userRoot = pathKey(this.userSkillsDir())
    const projectRoot = pathKey(dir)
    const skills = ((result?.data ?? []) as any[])
      .map((skill) => {
        const filePath = typeof skill.path === 'string' ? skill.path : ''
        const key = filePath ? pathKey(filePath) : ''
        const scope = key.startsWith(`${userRoot}/`)
          ? 'user'
          : key.startsWith(`${projectRoot}/`)
            ? 'project'
            : 'builtin'
        return {
          id: String(skill.id ?? ''),
          name: String(skill.name ?? skill.id ?? ''),
          description: typeof skill.description === 'string' ? skill.description : '',
          path: filePath,
          directory: filePath ? path.dirname(filePath) : '',
          scope,
          autoinvoke: Boolean(skill.autoinvoke),
        }
      })
      .filter((skill) => skill.id)
      .sort((a, b) => {
        if (a.scope !== b.scope) return a.scope === 'user' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
    return { skills, searchRoots: { user: this.userSkillsDir(), project: [this.projectSkillsDir(dir), path.join(dir, '.claude', 'skills')] } }
  }

  private async skillCreate(params: Record<string, any>): Promise<Record<string, any>> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const scope: 'user' | 'project' = params.scope === 'project' ? 'project' : 'user'
    const name = String(params.name ?? '').trim()
    const description = String(params.description ?? '').trim()
    const content = String(params.content ?? '').trim()
    if (!name) throw new Error('Enter a skill name.')
    if (!content) throw new Error('Write the skill instructions first.')
    const target = this.skillFileTarget(dir, scope, String(params.id ?? name))
    mkdirSync(target.folder, { recursive: true })
    writeFileSync(target.file, skillDocument(name, description, content), 'utf8')
    await this.applyConfigChange(dir)
    return { ok: true, skill: { id: target.id, name, description, path: target.file, scope }, ...(await this.skillsList({ directory: dir })) }
  }

  private async skillUpload(params: Record<string, any>): Promise<Record<string, any>> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const scope: 'user' | 'project' = params.scope === 'project' ? 'project' : 'user'
    const content = String(params.content ?? '')
    if (!content.trim()) throw new Error('That Markdown file is empty.')
    const fileName = String(params.fileName ?? 'skill.md').replace(/\\/g, '/')
    const baseName = path.basename(fileName).replace(/\.md$/i, '')
    const parsed = readSkillTitle(content, baseName || 'skill')
    const target = this.skillFileTarget(dir, scope, String(params.id ?? parsed.name ?? baseName))
    mkdirSync(target.folder, { recursive: true })
    writeFileSync(
      target.file,
      /^---\r?\n/.test(content) ? `${content.trimEnd()}\n` : skillDocument(parsed.name, parsed.description, parsed.body),
      'utf8',
    )
    await this.applyConfigChange(dir)
    return {
      ok: true,
      skill: { id: target.id, name: parsed.name, description: parsed.description, path: target.file, scope },
      ...(await this.skillsList({ directory: dir })),
    }
  }

  private async skillDelete(params: Record<string, any>): Promise<Record<string, any>> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const scope: 'user' | 'project' = params.scope === 'project' ? 'project' : 'user'
    const target = this.skillFileTarget(dir, scope, String(params.id ?? ''))
    if (!existsSync(target.folder)) throw new Error('That skill is no longer installed.')
    rmSync(target.folder, { recursive: true, force: true })
    await this.applyConfigChange(dir)
    return { ok: true, ...(await this.skillsList({ directory: dir })) }
  }

  private instructionsFile(scope: 'global' | 'project', directory: string): string {
    return scope === 'project' ? this.projectInstructionsPath(directory) : this.globalInstructionsPath()
  }

  private instructionsGet(params: Record<string, any>): Record<string, any> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const scope: 'global' | 'project' = params.scope === 'project' ? 'project' : 'global'
    const file = this.instructionsFile(scope, dir)
    let text = ''
    try {
      if (existsSync(file)) text = readFileSync(file, 'utf8')
    } catch {
      text = ''
    }
    return {
      scope,
      text,
      words: countWords(text),
      path: file,
      maxWords: AGENT_INSTRUCTIONS_MAX_WORDS,
    }
  }

  private async instructionsSet(params: Record<string, any>): Promise<Record<string, any>> {
    const dir = path.resolve(params.directory || this.currentLocation())
    const scope: 'global' | 'project' = params.scope === 'project' ? 'project' : 'global'
    const text = String(params.text ?? '')
    const words = countWords(text)
    if (words > AGENT_INSTRUCTIONS_MAX_WORDS) {
      throw new Error(
        `Agent instructions have ${words.toLocaleString()} words. The maximum is ${AGENT_INSTRUCTIONS_MAX_WORDS.toLocaleString()} words.`,
      )
    }
    const file = this.instructionsFile(scope, dir)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text, 'utf8')
    await this.applyConfigChange(dir)
    return { ok: true, scope, text, words, path: file, maxWords: AGENT_INSTRUCTIONS_MAX_WORDS }
  }

  private async diagnosticsModel(): Promise<Record<string, any>> {
    let localStatus: LocalStatus | null = null
    try {
      await this.ensureLocalInitialized()
      localStatus = await this.localModels.status(false)
    } catch {
      localStatus = null
    }
    return {
      selectedModel: this.settings.selectedModel,
      globalReceipt: this.globalReceipt,
      sessions: Object.fromEntries(
        Array.from(this.sessionReceipts.entries(), ([sessionID, receipt]) => [
          sessionID,
          { model: this.sessionModels.get(sessionID) ?? receipt.resolved, receipt },
        ]),
      ),
      switching: Array.from(this.switching),
      local: localStatus
        ? {
            runningModelId: localStatus.engine.runningModelId,
            runningModelPath: localStatus.engine.runningModelPath,
            runningModelBuild: localStatus.engine.runningModelBuild,
            runningInstanceId: localStatus.engine.runningInstanceId,
            runningPort: localStatus.engine.runningPort,
            enginePath: localStatus.engine.path,
            engineKind: localStatus.engine.kind,
          }
        : null,
      logPath: path.join(this.paths.dataDir, 'logs', 'model-routing.log'),
    }
  }

  private async localSnapshot(extra: Record<string, any> = {}): Promise<Record<string, any>> {
    return { ok: true, ...extra, ...(await this.snapshot(this.currentLocation())) }
  }

  private async localStatusRpc(params: Record<string, any>): Promise<{ status: LocalStatus }> {
    await this.ensureLocalInitialized()
    const refresh = Boolean(params.refresh)
    if (refresh) this.localModels.clearCache()
    return { status: await this.localModels.status(refresh) }
  }

  private async localSyncRpc(): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    const status = await this.localModels.status(false)
    if (
      this.settings.selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID &&
      !status.models.some((model) => model.id === this.settings.selectedModel!.id)
    ) {
      this.settings.selectedModel = null
      this.globalReceipt = null
      this.invalidateLocalReceipts()
      this.saveSettings()
    }
    await this.syncLocalProvider()
    return this.localSnapshot({ status })
  }

  private async localSelectModel(params: Record<string, any>): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    const id = String(params.id ?? '').trim()
    const info = await this.localModels.findModel(id)
    if (!info) throw new Error('That local model was not found in the model folder.')
    const selected = await this.selectGlobalModel({ providerID: LOCAL_MODELS_PROVIDER_ID, id: info.id })
    if (!selected) throw new Error('Could not select that local model.')
    return this.localSnapshot({ model: selected.model, receipt: selected.receipt })
  }

  private async localLoadModel(params: Record<string, any>): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    const id = String(params.id ?? '').trim()
    const info = await this.localModels.findModel(id)
    if (!info) throw new Error('That local model was not found in the model folder.')
    const target: ModelRef = { providerID: LOCAL_MODELS_PROVIDER_ID, id: info.id }
    const sessionID = typeof params.sessionID === 'string' ? params.sessionID.trim() : ''
    const result = sessionID
      ? await this.switchModelForSession(sessionID, target)
      : await this.selectGlobalModel(target)
    if (!result) throw new Error('Could not select that local model.')
    const receipt = result.receipt
    return this.localSnapshot({
      loaded: { baseUrl: this.localModels.runningBaseUrl, port: receipt.runtime.port ?? null },
      model: result.model,
      receipt,
      sessionID: sessionID || null,
      ...(sessionID ? { contextReset: 'contextReset' in result ? result.contextReset : false } : {}),
    })
  }

  private async localStopEngineRpc(): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    await this.localModels.stopEngine()
    this.invalidateLocalReceipts()
    await this.syncLocalProvider()
    return this.localSnapshot()
  }

  private async localStopLoadRpc(): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    await this.localModels.stopEngine()
    this.invalidateLocalReceipts()
    return { ok: true, engine: await this.localModels.getEngineInfo(false) }
  }

  private async localRemoveModel(params: Record<string, any>): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    const id = String(params.id ?? '').trim()
    await this.localModels.removeLocalModel(id)
    if (this.settings.selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID && this.settings.selectedModel.id === id) {
      this.settings.selectedModel = null
      this.globalReceipt = null
      this.invalidateLocalReceipts()
      this.saveSettings()
    }
    await this.syncLocalProvider()
    return this.localSnapshot()
  }

  private async localSetModelDir(params: Record<string, any>): Promise<Record<string, any>> {
    await this.ensureLocalInitialized()
    const raw = String(params.path ?? '').trim()
    if (!raw) throw new Error('Choose a folder for local models.')
    const target = path.resolve(raw)
    if (existsSync(target) && !isDirectory(target)) throw new Error('That path is not a folder.')
    if (pathKey(target) !== pathKey(this.localModelDir())) {
      const current = await this.localModels.status(false)
      const active = current.downloads.some(
        (item) => item.status === 'downloading' || item.status === 'queued' || item.status === 'paused',
      )
      if (active) {
        throw new Error('Finish, cancel, or remove active downloads before changing the model folder.')
      }
    }
    try {
      mkdirSync(target, { recursive: true })
    } catch (error) {
      throw new Error(`Could not create that model folder: ${errorMessage(error)}`)
    }
    this.settings.localModelDir = target
    this.saveSettings()
    this.localModels.clearCache()
    this.localModels.forgetDownloadsOutside(target)
    const status = await this.localModels.status(false)
    if (
      this.settings.selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID &&
      !status.models.some((model) => model.id === this.settings.selectedModel!.id)
    ) {
      this.settings.selectedModel = null
      this.globalReceipt = null
      this.invalidateLocalReceipts()
      this.saveSettings()
    }
    const engineInfo = await this.localModels.getEngineInfo(false)
    if (engineInfo.runningModelId && !status.models.some((model) => model.id === engineInfo.runningModelId)) {
      await this.localModels.stopEngine()
      this.invalidateLocalReceipts()
    }
    await this.syncLocalProvider()
    return this.localSnapshot()
  }

  async dispatch(method: string, params: Record<string, any> = {}): Promise<any> {
    switch (method) {
      case 'bootstrap': {
        const preferredProviderID =
          typeof params.preferredProviderID === 'string' && params.preferredProviderID.trim()
            ? params.preferredProviderID.trim()
            : null
        return this.snapshot(this.currentLocation(), { preferredProviderID })
      }
      case 'status':
        return {
          ready: true,
          connected: this.connected,
          version: '0.1.0',
          dataDir: this.paths.dataDir,
          engineDir: this.paths.engineDir,
          configDir: this.paths.configDir,
          workspaceDir: this.paths.workspaceDir,
        }
      case 'runtime.refresh':
        return this.refreshRuntime()
      case 'projects.open':
        return this.openProject(String(params.path ?? ''))
      case 'projects.create':
        return this.createProject(params)
      case 'projects.remove':
        return this.removeProject(params)
      case 'jobs.list':
        return this.listJobs(params)
      case 'jobs.cancel':
        return this.cancelJob(params)
      case 'projects.list':
        return { projects: await this.listProjects() }
      case 'models.list': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const catalog = await this.catalog(dir)
        const decision = this.reconcileSelection(catalog.models, catalog.defaultModel, catalog.catalogStatus)
        return {
          models: catalog.models,
          defaultModel: catalog.defaultModel,
          selectedModel: decision.selectedModel,
          selectionStatus: decision.selectionStatus,
          catalogStatus: catalog.catalogStatus,
          catalogError: catalog.catalogError,
        }
      }
      case 'providers.list': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const catalog = await this.catalog(dir)
        return { providers: catalog.providers, localRuntimes: catalog.localRuntimes }
      }
      case 'integrations.list': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const catalog = await this.catalog(dir)
        return { integrations: catalog.integrations }
      }
      case 'commands.list': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const catalog = await this.catalog(dir)
        return { commands: catalog.commands }
      }
      case 'integrations.connectKey':
        return this.connectKey(params)
      case 'integrations.oauth.start':
        return this.oauthStart(params)
      case 'integrations.oauth.status':
        return this.oauthStatus(params)
      case 'integrations.oauth.complete':
        return this.oauthComplete(params)
      case 'integrations.oauth.cancel':
        return this.oauthCancel(params)
      case 'integrations.connectExternal':
        return this.connectExternal(params)
      case 'providers.customModels':
        return this.fetchCustomModels(params)
      case 'providers.addCustom':
        return this.addCustomProvider(params)
      case 'providers.removeCustom':
        return this.removeCustomProvider(params)
      case 'local.status':
        return this.localStatusRpc(params)
      case 'local.sync':
        return this.localSyncRpc()
      case 'local.search': {
        const query = typeof params.query === 'string' ? params.query : ''
        const limit = Number(params.limit) || 30
        return { models: await this.localModels.search(query, limit) }
      }
      case 'local.repo':
        return { repo: await this.localModels.repo(String(params.repoId ?? ''), true) }
      case 'local.startDownload':
        return { download: await this.localModels.startDownload(params) }
      case 'local.pauseDownload':
        return { download: this.localModels.pauseDownload(String(params.id ?? '')) }
      case 'local.resumeDownload':
        return { download: await this.localModels.resumeDownload(String(params.id ?? '')) }
      case 'local.cancelDownload':
        return { download: await this.localModels.cancelDownload(String(params.id ?? '')) }
      case 'local.removeDownload': {
        await this.localModels.removeDownload(String(params.id ?? ''))
        await this.syncLocalProvider()
        return this.localSnapshot()
      }
      case 'local.stopLoad':
        return this.localStopLoadRpc()
      case 'local.removeModel':
        return this.localRemoveModel(params)
      case 'local.setModelDir':
        return this.localSetModelDir(params)
      case 'local.selectModel':
        return this.localSelectModel(params)
      case 'local.loadModel':
        return this.localLoadModel(params)
      case 'local.stopEngine':
        return this.localStopEngineRpc()
      case 'sessions.list':
        return {
          sessions: await this.listSessions(
            typeof params.search === 'string' ? params.search : undefined,
            typeof params.directory === 'string' ? params.directory : undefined,
          ),
        }
      case 'sessions.create':
        return this.createSession(params)
      case 'sessions.get': {
        const sessionID = String(params.sessionID ?? '')
        const session = await this.sdk.session.get({ sessionID })
        return { session: mapSession(session) }
      }
      case 'sessions.rename': {
        const sessionID = String(params.sessionID ?? '')
        const title = String(params.title ?? '').trim().replace(/\s+/g, ' ').slice(0, 120)
        if (!sessionID) throw new Error('Missing session.')
        if (!title) throw new Error('Enter a chat title.')
        await this.sdk.session.update({ sessionID, title })
        const session = await this.sdk.session.get({ sessionID })
        return { session: mapSession(session) }
      }
      case 'sessions.delete': {
        const sessionID = String(params.sessionID ?? '')
        if (!sessionID) throw new Error('Missing session.')
        try {
          await this.sdk.session.interrupt({ sessionID })
        } catch {
          // The session may already be idle.
        }
        this.activeSessions.delete(sessionID)
        await this.sdk.session.remove({ sessionID })
        return { ok: true }
      }
      case 'sessions.messages':
        return this.sessionMessages(params)
      case 'sessions.prompt':
        return this.promptSession(params)
      case 'sessions.command':
        return this.commandSession(params)
      case 'sessions.compact':
        return this.compactSession(params)
      case 'sessions.interrupt': {
        const sessionID = String(params.sessionID ?? '')
        const result = await this.sdk.session.interrupt({ sessionID })
        return { result }
      }
      case 'sessions.switchModel':
      case 'sessions.setModel': {
        const sessionID = String(params.sessionID ?? '')
        const model = normalizeModelRef(params.model)
        if (!sessionID || !model) throw new Error('Choose a model first.')
        return this.switchModelForSession(sessionID, model)
      }
      case 'model.select': {
        const model = normalizeModelRef(params.model)
        const result = await this.selectGlobalModel(model)
        if (!result) throw new Error('Could not select that model.')
        return { ...result, settings: { ...this.settings, selectedModel: result.model } }
      }
      case 'skills.list':
        return this.skillsList(params)
      case 'skills.create':
        return this.skillCreate(params)
      case 'skills.upload':
        return this.skillUpload(params)
      case 'skills.delete':
        return this.skillDelete(params)
      case 'instructions.get':
        return this.instructionsGet(params)
      case 'instructions.set':
        return this.instructionsSet(params)
      case 'diagnostics.model':
        return this.diagnosticsModel()
      case 'sessions.switchAgent': {
        const sessionID = String(params.sessionID ?? '')
        const agent = String(params.agent ?? '')
        if (!sessionID || !agent) throw new Error('Choose an agent first.')
        await this.sdk.session.switchAgent({ sessionID, agent })
        return { agent }
      }
      case 'sessions.setApprovalMode': {
        const sessionID = String(params.sessionID ?? '')
        const mode: ApprovalMode =
          params.mode === 'auto' || params.mode === 'plan' || params.mode === 'ask' ? params.mode : 'ask'
        if (sessionID) {
          await this.sdk.session.update({ sessionID, permissions: rulesetFor(mode) })
          await this.sdk.session.switchAgent({ sessionID, agent: agentFor(mode) })
        }
        this.settings.approvalMode = mode
        this.saveSettings()
        return { mode }
      }
      case 'permissions.list': {
        const permissions = await this.sdk.permission.list({ sessionID: String(params.sessionID ?? '') })
        return { permissions: permissions ?? [] }
      }
      case 'permissions.reply': {
        const sessionID = String(params.sessionID ?? '')
        const requestID = String(params.requestID ?? '')
        const decision =
          params.decision === 'always' || params.decision === 'reject' ? params.decision : 'once'
        await this.sdk.permission.reply({ sessionID, requestID, decision })
        return { ok: true }
      }
      case 'diffs.session': {
        const diffs = await this.sdk.session.diff({ sessionID: String(params.sessionID ?? '') })
        return { diffs: diffs ?? [] }
      }
      case 'vcs.get': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const result = await this.sdk.vcs.get({ location: { directory: dir } })
        return { vcs: result.data }
      }
      case 'vcs.status': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const result = await this.sdk.vcs.status({ location: { directory: dir } })
        return { status: result.data ?? [] }
      }
      case 'vcs.diff': {
        const dir = path.resolve(params.directory || this.currentLocation())
        const mode = params.mode === 'branch' || params.mode === 'committed' ? params.mode : 'working'
        const result = await this.sdk.vcs.diff({
          location: { directory: dir },
          mode,
          untracked: 'files',
        })
        return { diffs: result.data ?? [] }
      }
      case 'vcs.init': {
        const dir = path.resolve(params.directory || this.currentLocation())
        await this.sdk.vcs.init({ location: { directory: dir } })
        if (this.activeSessions.size === 0) {
          try {
            await this.sdk.debug?.location?.evict?.({ location: { directory: dir } })
          } catch {
            // Best effort: creating .git already succeeded.
          }
          this.locationCache.delete(dir)
          await this.ensureLocation(dir)
        }
        return { ok: true }
      }
      case 'settings.get':
        return { settings: this.settings }
      case 'settings.update': {
        if (params.approvalMode === 'ask' || params.approvalMode === 'auto' || params.approvalMode === 'plan') {
          this.settings.approvalMode = params.approvalMode
        }
        if (params.selectedModel !== undefined) {
          if (params.selectedModel === null) {
            this.selectionGeneration++
            this.settings.selectedModel = null
            this.globalReceipt = null
            this.saveSettings()
            this.emit('model.selection', { model: null })
          } else {
            await this.selectGlobalModel(normalizeModelRef(params.selectedModel))
          }
        }
        if (params.appearance !== undefined) {
          this.settings.appearance = normalizeAppearance(
            { ...this.settings.appearance, ...(params.appearance ?? {}) },
            this.settings.appearance,
          )
        }
        this.saveSettings()
        return { settings: { ...this.settings } }
      }
      case 'shutdown':
        await this.close()
        return { ok: true }
      default:
        throw new Error(`Unknown engine method: ${method}`)
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.eventAbort.abort()
    try {
      await this.localModels.shutdown()
    } catch {
      // Local runtime cleanup is best effort.
    }
    try {
      await this.sdk.close()
    } catch {
      // already closed
    }
  }
}

export async function runEngine(paths: EnginePaths, send: Send): Promise<void> {
  const engine = new Engine(paths, send)
  await engine.start()

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  let shuttingDown = false
  // Requests run in arrival order. Model switches and prompts must never race each other.
  let queue: Promise<void> = Promise.resolve()

  const FAST_METHODS = new Set([
    'local.status',
    'local.search',
    'local.repo',
    'local.stopLoad',
    'local.loadModel',
    'model.select',
    'sessions.setModel',
    'sessions.switchModel',
    'sessions.interrupt',
    'jobs.list',
    'jobs.cancel',
  ])
  const respond = (id: number, method: string, result: unknown): void => {
    send({ type: 'response', id, result: result ?? null })
    if (method === 'shutdown' && !shuttingDown) {
      shuttingDown = true
      setTimeout(() => process.exit(0), 50)
    }
  }
  const fail = (id: number, error: unknown): void => {
    send({
      type: 'response', id,
      error: { message: sanitizeText(errorMessage(error)) },
    })
  }

  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let request: RpcRequest
    try {
      request = JSON.parse(trimmed)
    } catch {
      return
    }
    if (!request || typeof request.id !== 'number' || typeof request.method !== 'string') return
    // Shutdown and read-only local model calls must not wait behind a long model load.
    if (request.method === 'shutdown' && !shuttingDown) {
      void engine.close().then(
        () => respond(request.id, 'shutdown', { ok: true }),
        (error) => {
          fail(request.id, error)
          shuttingDown = true
          setTimeout(() => process.exit(0), 50)
        },
      )
      return
    }
    if (FAST_METHODS.has(request.method)) {
      void engine.dispatch(request.method, request.params ?? {}).then(
        (result) => send({ type: 'response', id: request.id, result: result ?? null }),
        (error) => fail(request.id, error),
      )
      return
    }
    queue = queue.then(async () => {
      try {
        const result = await engine.dispatch(request.method, request.params ?? {})
        respond(request.id, request.method, result)
      } catch (error) {
        fail(request.id, error)
      }
    })
  })

  rl.on('close', () => {
    if (shuttingDown) return
    shuttingDown = true
    void engine.close().finally(() => process.exit(0))
  })
}
