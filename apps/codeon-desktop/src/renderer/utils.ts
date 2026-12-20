import type { ApprovalMode, FileDiff, ModelInfo, ModelRef, PermissionRequest, UiTool } from './types'

export const LOCAL_MODELS_PROVIDER_ID = 'custom-codeon-local'

export function basename(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? value
}

export type AttachmentKind = 'image' | 'video' | 'audio' | 'file'

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'wmv', 'flv'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus'])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg', 'ico'])

export function attachmentKind(name: string, mime?: string): AttachmentKind {
  const type = (mime ?? '').toLowerCase()
  if (type.startsWith('image/')) return 'image'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  return 'file'
}

export function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return ''
  const diff = Date.now() - timestamp
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  if (diff < 172_800_000) return 'yesterday'
  const date = new Date(timestamp)
  const now = new Date()
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function formatContext(tokens: number | null | undefined): string | null {
  if (!tokens) return null
  if (tokens >= 1_000_000) {
    const value = tokens / 1_000_000
    return `${Number.isInteger(value) ? value : value.toFixed(1)}M context`
  }
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K context`
  return `${tokens} context`
}

const VARIANT_LABELS: Record<string, string> = {
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
}

export function variantLabel(variant: string | null | undefined): string {
  if (!variant) return 'Default'
  const known = VARIANT_LABELS[variant.toLowerCase()]
  if (known) return known
  return variant.charAt(0).toUpperCase() + variant.slice(1).replace(/[_-]+/g, ' ')
}

export function approvalLabel(mode: ApprovalMode): string {
  if (mode === 'auto') return 'Auto-approve'
  if (mode === 'plan') return 'Plan mode'
  return 'Ask first'
}

export function approvalDescription(mode: ApprovalMode): string {
  if (mode === 'auto') return 'Run commands and edit files without asking.'
  if (mode === 'plan') return 'Plan changes without editing files. Commands still ask.'
  return 'Ask before running commands or editing files.'
}

export function sanitizeLabel(value: string): string {
  return value
    .replace(/\bCodex\b/g, 'Codeon')
}

export function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  let text = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  if (!text) return 'Something went wrong.'
  if (/free models/i.test(text) || /UpgradeRequired/i.test(text) || /Update Codeon/i.test(text)) {
    return 'This model needs a provider account or API key. Connect a provider or use a local model.'
  }
  text = text
    .replace(/\bCodex\b/g, 'Codeon')
  return text
}

export function cleanMessageError(error: unknown): string {
  const text = sanitizeError(error)
  if (/^step interrupted$/i.test(text) || /^interrupted$/i.test(text)) return 'Stopped.'
  return text
}

export function toolMeta(name: string, input: any): { label: string; target: string } {
  const value = input && typeof input === 'object' ? input : {}
  switch (name) {
    case 'shell':
      return { label: 'Run command', target: String(value.command ?? '') }
    case 'write':
      return { label: 'Write file', target: String(value.path ?? value.filePath ?? '') }
    case 'edit':
      return { label: 'Edit file', target: String(value.path ?? value.filePath ?? '') }
    case 'read':
      return { label: 'Read file', target: String(value.path ?? value.filePath ?? '') }
    case 'grep':
      return { label: 'Search', target: String(value.pattern ?? '') }
    case 'glob':
      return { label: 'Find files', target: String(value.pattern ?? '') }
    case 'webfetch':
      return { label: 'Fetch URL', target: String(value.url ?? '') }
    case 'websearch':
      return { label: 'Web search', target: String(value.query ?? value.q ?? '') }
    case 'question':
      return { label: 'Question', target: '' }
    case 'task':
      return { label: 'Subagent', target: String(value.description ?? value.agent ?? '') }
    case 'todowrite':
      return { label: 'Update plan', target: '' }
    case 'patch':
      return { label: 'Apply patch', target: String(value.path ?? '') }
    case 'codeon':
      return { label: 'Codeon', target: '' }
    default:
      return { label: sanitizeLabel(name.replace(/[_-]+/g, ' ')), target: '' }
  }
}

export function parseToolInput(input: any): any {
  if (typeof input !== 'string') return input
  const trimmed = input.trim()
  if (!trimmed) return ''
  try {
    return JSON.parse(trimmed)
  } catch {
    return input
  }
}

export function toolOutput(tool: UiTool): string {
  if (tool.output) return tool.output
  const content = Array.isArray(tool.content) ? tool.content : []
  const text = content
    .filter((item: any) => item?.type === 'text')
    .map((item: any) => String(item.text ?? ''))
    .join('\n')
  const files = content
    .filter((item: any) => item?.type === 'file')
    .map((item: any) => String(item.name || item.uri || 'file'))
  return [text, files.length ? `Files: ${files.join(', ')}` : ''].filter(Boolean).join('\n')
}

export function extractPermissionDiffs(request: PermissionRequest): FileDiff[] {
  const files = request.metadata?.files
  if (!Array.isArray(files)) return []
  return files
    .filter((item: any) => item && typeof item.patch === 'string')
    .map((item: any) => ({
      file: String(item.file ?? ''),
      patch: String(item.patch ?? ''),
      additions: Number(item.additions ?? 0),
      deletions: Number(item.deletions ?? 0),
      status: String(item.status ?? 'modified'),
    }))
}

export function extractToolDiffs(tool: UiTool): FileDiff[] {
  const files = tool.metadata?.files
  if (!Array.isArray(files)) return []
  return files
    .filter((item: any) => item && typeof item.patch === 'string')
    .map((item: any) => ({
      file: String(item.file ?? ''),
      patch: String(item.patch ?? ''),
      additions: Number(item.additions ?? 0),
      deletions: Number(item.deletions ?? 0),
      status: String(item.status ?? 'modified'),
    }))
}

export function fileStatusLabel(status: string): string {
  if (status === 'added') return 'Added'
  if (status === 'deleted') return 'Deleted'
  if (status === 'modified') return 'Modified'
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Changed'
}

export function diffStatusClass(status: string): string {
  if (status === 'added') return 'status-added'
  if (status === 'deleted') return 'status-deleted'
  return 'status-modified'
}

export function providerSortRank(providerID: string, providerName: string): number {
  const id = providerID.toLowerCase()
  const key = `${providerID} ${providerName}`.toLowerCase()
  const local = id === 'custom-codeon-local' || id === 'ollama' || id === 'lmstudio' || id === 'vllm' || id.startsWith('custom-')
  if (local) return 90
  if (id === 'anthropic' || id === 'claude-agent' || key.includes('anthropic') || /(^|\s)claude(\s|$)/.test(key)) return 0
  if (id === 'openai' || id.startsWith('openai') || key.includes('openai') || key.includes('chatgpt')) return 1
  if (id.startsWith('google') || key.includes('google') || key.includes('gemini')) return 2
  if (id === 'xai' || /(^|\s)xai(\s|$)/.test(key) || key.includes('grok')) return 3
  if (id.includes('meta') || /(^|\s)meta(\s|$)/.test(key)) return 4
  if (id.includes('mistral')) return 5
  if (id.includes('deepseek')) return 6
  if (id.includes('qwen') || id.includes('alibaba')) return 7
  if (id.includes('openrouter')) return 8
  if (id.includes('groq')) return 9
  if (id.includes('nvidia')) return 10
  if (id.includes('github-copilot') || key.includes('copilot')) return 11
  return 50
}

export function providerDisplayName(providerID: string, providerName: string): string {
  const id = providerID.toLowerCase()
  const key = `${providerID} ${providerName}`.toLowerCase()
  if (id === 'anthropic' || id === 'claude-agent' || key.includes('anthropic') || /(^|\s)claude(\s|$)/.test(key)) {
    return 'Claude'
  }
  if (id === 'custom-codeon-local') return 'Local Models'
  return providerName
}

export function groupModels(models: ModelInfo[]): Array<{ providerID: string; providerName: string; models: ModelInfo[] }> {
  const groups = new Map<string, { providerID: string; providerName: string; models: ModelInfo[] }>()
  for (const model of models) {
    let group = groups.get(model.providerID)
    if (!group) {
      group = { providerID: model.providerID, providerName: model.providerName, models: [] }
      groups.set(model.providerID, group)
    }
    group.models.push(model)
  }
  for (const group of groups.values()) {
    group.models.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
  }
  return Array.from(groups.values()).sort((a, b) => {
    const rank = providerSortRank(a.providerID, a.providerName) - providerSortRank(b.providerID, b.providerName)
    if (rank !== 0) return rank
    return providerDisplayName(a.providerID, a.providerName).localeCompare(
      providerDisplayName(b.providerID, b.providerName),
      undefined,
      { sensitivity: 'base' },
    )
  })
}

export function filterModels(models: ModelInfo[], query: string): ModelInfo[] {
  const q = query.trim().toLowerCase()
  if (!q) return models
  return models.filter(
    (model) =>
      model.name.toLowerCase().includes(q) ||
      model.id.toLowerCase().includes(q) ||
      model.providerName.toLowerCase().includes(q) ||
      model.providerID.toLowerCase().includes(q),
  )
}

export function modelRefEquals(
  a: { providerID: string; id: string; variant?: string } | null,
  b: { providerID: string; id: string; variant?: string } | null,
): boolean {
  if (!a || !b) return a === b
  return a.providerID === b.providerID && a.id === b.id && (a.variant ?? '') === (b.variant ?? '')
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
}

export function shortcutModifier(): string {
  return isMacPlatform() ? '⌘' : 'Ctrl'
}

export function normalizeModelRef(value: unknown): ModelRef | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  const providerID = typeof input.providerID === 'string' ? input.providerID : ''
  const id = typeof input.id === 'string' ? input.id : ''
  if (!providerID || !id) return null
  const variant = typeof input.variant === 'string' && input.variant ? input.variant : undefined
  return variant ? { providerID, id, variant } : { providerID, id }
}

export function pathKey(value: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '')
  return isMacPlatform() ? normalized : normalized.toLowerCase()
}

export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return pathKey(a) === pathKey(b)
}

export function smallLocalModelWarning(model: {
  providerID?: string
  id?: string
  name?: string
  isLocal?: boolean
  local?: boolean
  paramsB?: number | null
  sizeBytes?: number | null
} | null | undefined): string | null {
  if (!model) return null
  const local = model.local === true || model.isLocal === true || model.providerID === 'custom-codeon-local'
  if (!local) return null
  if (typeof model.paramsB === 'number' && Number.isFinite(model.paramsB)) {
    return model.paramsB > 0 && model.paramsB < 4 ? 'Small model. Web and tools work better with a 4B+ model.' : null
  }
  if (typeof model.sizeBytes === 'number' && Number.isFinite(model.sizeBytes) && model.sizeBytes > 0) {
    if (model.sizeBytes < 2_500_000_000) return 'Small model. Web and tools work better with a 4B+ model.'
  }
  const text = `${model.id ?? ''} ${model.name ?? ''}`
  for (const match of text.matchAll(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?![a-z0-9])/gi)) {
    const value = Number(match[1])
    if (Number.isFinite(value) && value > 0) {
      return value < 4 ? 'Small model. Web and tools work better with a 4B+ model.' : null
    }
  }
  return null
}
