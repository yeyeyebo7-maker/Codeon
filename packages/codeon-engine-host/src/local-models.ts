import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs, { readFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { localModelBuild, localReceipt, type RuntimeReceipt } from './model-routing'
import {
  GgufParseError,
  classifyGguf,
  classifyGgufFileName,
  estimateRunMemory,
  isAuxiliaryGgufPath,
  isLowQualityQuant,
  parseGgufBuffer,
  parseSplitPart,
  quantizationFromFileName,
  sanitizeModelFileName,
  sanitizeRelativeGgufPath,
  splitPartName,
  type GgufClassification,
  type GgufMetadata,
  type GgufSplitPart,
} from './local-gguf'

const execFileAsync = promisify(execFile)
const GiB = 1024 ** 3
const MiB = 1024 ** 2

export const LOCAL_MODELS_PROVIDER_ID = 'custom-codeon-local'

export type LocalFit = 'good' | 'tight' | 'too-large' | 'no-disk'

export type LocalHardwareInfo = {
  os: string
  arch: string
  platform: string
  cpuModel: string
  cpuCores: number
  totalRamGb: number
  freeRamGb: number
  gpuName: string | null
  gpuVramGb: number | null
  gpuUnified: boolean
  usableMemoryGb: number
  freeDiskGb: number
  modelDir: string
}

export type LocalEngineInfo = {
  found: boolean
  name: string | null
  path: string | null
  kind: 'locally-uncensored' | 'llama.cpp' | null
  runningModelId: string | null
  runningPort: number | null
  runningModelPath: string | null
  runningModelBuild: string | null
  runningInstanceId: string | null
  loadingModelId: string | null
  error: string | null
}

export type LocalModelInfo = {
  id: string
  fileName: string
  path: string
  displayName: string
  sizeBytes: number
  quantization: string | null
  architecture: string | null
  contextLength: number | null
  contextTokens: number
  layers: number | null
  modifiedAt: number
  requiredGb: number
  paramsB: number | null
  fit: LocalFit
  fitReason: string
  source: string | null
  parts: number
  supportsThinking: boolean
  qwen35: boolean
}

export type HfModelSummary = {
  id: string
  author: string
  downloads: number
  likes: number
  tags: string[]
  pipelineTag: string | null
  lastModified: string | null
  gated: boolean
  license: string | null
}

export type HfDownloadPart = {
  path: string
  fileName: string
  sizeBytes: number
  sha256: string | null
}

export type HfModelFile = {
  id: string
  path: string
  fileName: string
  quant: string | null
  sizeBytes: number
  sha256: string | null
  runnable: boolean
  kind: string
  note: string
  requiredGb: number | null
  fit: LocalFit | null
  fitReason: string | null
  recommended: boolean
  parts: HfDownloadPart[]
}

export type HfRepoDetail = HfModelSummary & {
  readme: string | null
  files: HfModelFile[]
}

export type LocalDownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled'
export type LocalDownloadPartStatus = 'pending' | 'downloading' | 'completed'

export type LocalDownloadPart = {
  path: string
  fileName: string
  destination: string
  sizeBytes: number
  receivedBytes: number
  sha256: string | null
  status: LocalDownloadPartStatus
}

export type LocalDownloadItem = {
  id: string
  repoId: string
  label: string
  filePath: string
  fileName: string
  destination: string
  files: LocalDownloadPart[]
  totalBytes: number
  receivedBytes: number
  speedBps: number
  etaSeconds: number | null
  status: LocalDownloadStatus
  error: string | null
  createdAt: string
  updatedAt: string
  gguf?: GgufClassification
  requiredGb?: number | null
  fit?: LocalFit | null
}

export type LocalStatus = {
  hardware: LocalHardwareInfo
  engine: LocalEngineInfo
  models: LocalModelInfo[]
  downloads: LocalDownloadItem[]
  modelDir: string
}

type EngineCandidate = {
  path: string
  kind: 'locally-uncensored' | 'llama.cpp'
  name: string
}

type RunningEngine = {
  child: ChildProcess
  modelId: string
  port: number
  baseUrl: string
  receipt: RuntimeReceipt
}

type DownloadIntent = 'running' | 'pause' | 'cancel'
type ActiveDownload = {
  controller: AbortController
  intent: DownloadIntent
  done: Promise<void>
}

type HeaderCacheEntry = {
  size: number
  mtimeMs: number
  metadata: GgufMetadata | null
  error: string | null
}

export type LocalModelsOptions = {
  dataDir: string
  logDir: string
  getModelDir: () => string
  emit: (event: string, data: unknown) => void
}

type RawGgufEntry = {
  path: string
  size: number
  sha256: string | null
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fsp.access(target)
    return true
  } catch {
    return false
  }
}

async function fileStat(target: string): Promise<fs.Stats | null> {
  try {
    return await fsp.stat(target)
  } catch {
    return null
  }
}

async function unlinkQuietly(target: string): Promise<void> {
  await fsp.unlink(target).catch(() => undefined)
}

async function freeDiskGbAt(dir: string): Promise<number> {
  let target = dir
  for (;;) {
    try {
      await fsp.access(target)
      break
    } catch {
      const parent = path.dirname(target)
      if (parent === target) break
      target = parent
    }
  }
  try {
    const stat = await fsp.statfs(target)
    return round1((Number(stat.bavail) * Number(stat.bsize)) / GiB)
  } catch {
    return 0
  }
}

type GpuInfo = {
  name: string | null
  vramGb: number | null
  unified: boolean
}

async function detectNvidiaGpu(): Promise<GpuInfo | null> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'],
      { timeout: 3000, windowsHide: true, maxBuffer: 256 * 1024 },
    )
    const line = stdout
      .split(/\r?\n/)
      .map((value) => value.trim())
      .find(Boolean)
    if (!line) return null
    const [name, total] = line.split(',').map((value) => value.trim())
    const totalMb = Number(total)
    if (!name) return null
    return { name, vramGb: Number.isFinite(totalMb) && totalMb > 0 ? round1(totalMb / 1024) : null, unified: false }
  } catch {
    return null
  }
}

async function detectGpu(): Promise<GpuInfo> {
  const nvidia = await detectNvidiaGpu()
  if (nvidia) return nvidia
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          "Get-CimInstance Win32_VideoController | Where-Object { $_.Name -and $_.Name -notmatch 'Microsoft Basic' } | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress",
        ],
        { timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024 },
      )
      const text = stdout.trim()
      if (text) {
        const parsed = JSON.parse(text) as unknown
        const list = Array.isArray(parsed) ? parsed : [parsed]
        const gpus = list
          .map((entry) => {
            const item = entry as { Name?: string; AdapterRAM?: number }
            return item.Name ? { name: String(item.Name), ram: typeof item.AdapterRAM === 'number' ? item.AdapterRAM : 0 } : null
          })
          .filter((item): item is { name: string; ram: number } => Boolean(item))
        if (gpus.length > 0) {
          const primary =
            gpus.find((gpu) => !/intel|iris|uhd|hd graphics|radeon\(tm\) graphics|microsoft/i.test(gpu.name)) ?? gpus[0]!
          const unified = /intel|iris|uhd|hd graphics|radeon\(tm\) graphics|apple m/i.test(primary.name)
          return {
            name: primary.name,
            vramGb: !unified && primary.ram > 0 ? round1(primary.ram / GiB) : null,
            unified,
          }
        }
      }
    } catch {
      // Hardware detection is best effort.
    }
    return { name: null, vramGb: null, unified: false }
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('system_profiler', ['SPDisplaysDataType', '-json'], {
        timeout: 5000,
        maxBuffer: 1024 * 1024,
      })
      const parsed = JSON.parse(stdout) as {
        SPDisplaysDataType?: Array<{
          sppci_model?: string
          spdisplays_vram?: string
          spdisplays_vram_shared?: string
        }>
      }
      const gpu = parsed.SPDisplaysDataType?.[0]
      const name = gpu?.sppci_model ?? null
      const unified = /apple/i.test(name ?? '')
      return { name, vramGb: null, unified }
    } catch {
      return { name: null, vramGb: null, unified: false }
    }
  }
  try {
    const { stdout } = await execFileAsync('lspci', [], { timeout: 3000, maxBuffer: 1024 * 1024 })
    const line = stdout
      .split('\n')
      .find((entry) => /vga|3d|display/i.test(entry))
    const name = line ? line.replace(/^\S+\s+/, '').trim() : null
    return { name, vramGb: null, unified: false }
  } catch {
    return { name: null, vramGb: null, unified: false }
  }
}

function evaluateFit(sizeBytes: number, requiredGb: number, hardware: LocalHardwareInfo): { fit: LocalFit; fitReason: string } {
  if (hardware.freeDiskGb > 0 && sizeBytes > 0 && sizeBytes + 256 * MiB > hardware.freeDiskGb * GiB) {
    return {
      fit: 'no-disk',
      fitReason: `Needs ${formatBytesShort(sizeBytes)} on disk. This drive has ${hardware.freeDiskGb} GB free.`,
    }
  }
  const usable = hardware.usableMemoryGb
  if (requiredGb <= usable * 0.85) {
    return { fit: 'good', fitReason: `Fits in the ${usable} GB of memory this PC can use for a model.` }
  }
  if (requiredGb <= usable) {
    return {
      fit: 'tight',
      fitReason: `Close to the limit. This PC can use about ${usable} GB for a model. Close other apps before loading.`,
    }
  }
  return {
    fit: 'too-large',
    fitReason: `Needs about ${requiredGb} GB of memory. This PC can use about ${usable} GB for a model.`,
  }
}

function chooseContext(contextLength: number | null | undefined): number {
  // 16K leaves room for the coding agent prompt and tools before auto-compaction triggers.
  const raw = contextLength && contextLength >= 2048 ? contextLength : 16384
  return Math.max(2048, Math.min(16384, Math.floor(raw / 512) * 512))
}

/**
 * One slot gives each request the full context window. With auto parallel slots, llama-server's unified KV
 * pool is shared by concurrent requests (main step, background summary, title), so two requests overflow it
 * and fail with HTTP 500 even though each one fits on its own.
 */
export function localEngineArgs(
  model: Pick<LocalModelInfo, 'id' | 'path' | 'contextTokens'>,
  port: number,
): string[] {
  return [
    '--model',
    model.path,
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--alias',
    model.id,
    '--ctx-size',
    String(model.contextTokens),
    '--parallel',
    '1',
    '--jinja',
    '--no-webui',
  ]
}

function displayNameFor(metadata: GgufMetadata | null, fileName: string): string {
  const metaName = metadata?.name?.trim()
  if (metaName && metaName.length > 0 && metaName.length <= 80) return metaName
  const stem = fileName.replace(/\.gguf$/i, '').replace(/-\d+-of-\d+$/i, '')
  return stem.replace(/_+/g, ' ').trim() || fileName
}

function shortPathHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 8)
}

/** Accept a Hugging Face repository link, `org/repo` pair, or file link. */
export function parseHuggingFaceRepoInput(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(text)) return text
  if (!/^(https?:\/\/)?(www\.|huggingface\.co|hf\.co)/i.test(text)) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (url.hostname !== 'huggingface.co' && url.hostname !== 'www.huggingface.co' && url.hostname !== 'hf.co') return null
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const repoId = `${parts[0]}/${parts[1]}`
    return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repoId) ? repoId : null
  } catch {
    return null
  }
}

function hfHeaders(accept = 'application/json'): Record<string, string> {
  return {
    accept,
    'user-agent': 'Codeon/0.1 (local models)',
  }
}

function mapHfModel(item: Record<string, unknown>): HfModelSummary {
  const id = String(item.id ?? item.modelId ?? '')
  const tags = Array.isArray(item.tags) ? item.tags.map(String) : []
  const cardData = item.cardData && typeof item.cardData === 'object' ? (item.cardData as Record<string, unknown>) : {}
  const license = typeof cardData.license === 'string' ? cardData.license : (tags.find((tag) => tag.startsWith('license:'))?.slice(8) ?? null)
  return {
    id,
    author: id.includes('/') ? id.split('/')[0]! : 'unknown',
    downloads: Number(item.downloads ?? 0) || 0,
    likes: Number(item.likes ?? 0) || 0,
    tags,
    pipelineTag: typeof item.pipeline_tag === 'string' ? item.pipeline_tag : null,
    lastModified: typeof item.lastModified === 'string' ? item.lastModified : null,
    gated: Boolean(item.gated),
    license,
  }
}

function hfDownloadUrl(repoId: string, filePath: string): string {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
  return `https://huggingface.co/${repoId.split('/').map(encodeURIComponent).join('/')}/resolve/main/${encodedPath}?download=true`
}

async function searchHuggingFace(query: string, limit = 30): Promise<HfModelSummary[]> {
  const q = query.trim()
  const pageLimit = Math.min(Math.max(limit, 1), 40)
  const fetchList = async (useGgufTag: boolean): Promise<HfModelSummary[]> => {
    const params = new URLSearchParams()
    if (q) params.set('search', q)
    if (useGgufTag) params.set('filter', 'gguf')
    params.set('sort', 'downloads')
    params.set('direction', '-1')
    params.set('limit', String(pageLimit))
    params.set('full', 'false')
    const url = `https://huggingface.co/api/models?${params.toString()}`
    let response: Response
    try {
      response = await fetch(url, { headers: hfHeaders(), signal: AbortSignal.timeout(20_000), redirect: 'error' })
    } catch (error) {
      throw new Error(`Could not reach Hugging Face. Check your network connection. (${(error as Error).message})`)
    }
    if (response.status === 429) throw new Error('Hugging Face rate limit reached. Wait a minute and try again.')
    if (!response.ok) throw new Error(`Hugging Face returned HTTP ${response.status}.`)
    const body = (await response.json()) as unknown
    const list = Array.isArray(body) ? body : []
    return list.map((item) => mapHfModel(item as Record<string, unknown>)).filter((model) => model.id)
  }

  const results = await fetchList(true)
  if (q && results.length < 6) {
    try {
      const wider = await fetchList(false)
      const seen = new Set(results.map((model) => model.id))
      for (const item of wider) {
        if (seen.has(item.id)) continue
        const looksLikeGguf = /gguf/i.test(item.id) || item.tags.some((tag) => tag.toLowerCase() === 'gguf')
        if (!looksLikeGguf) continue
        results.push(item)
        seen.add(item.id)
      }
      results.sort((a, b) => b.downloads - a.downloads)
    } catch {
      // Keep the primary results when the wider request fails.
    }
  }
  return results.slice(0, pageLimit)
}

function buildRepoFiles(entries: RawGgufEntry[], hardware: LocalHardwareInfo): HfModelFile[] {
  const singles: RawGgufEntry[] = []
  const splitGroups = new Map<string, RawGgufEntry[]>()
  for (const entry of entries) {
    if (!/\.gguf$/i.test(entry.path)) continue
    if (isAuxiliaryGgufPath(entry.path)) continue
    const split = parseSplitPart(entry.path)
    if (split) {
      const base = entry.path.replace(/\\/g, '/').split('/').pop() ?? entry.path
      const dir = entry.path.replace(/\\/g, '/').slice(0, Math.max(0, entry.path.length - base.length))
      const key = `${dir}${split.prefix}::${split.total}`
      const list = splitGroups.get(key) ?? []
      list.push(entry)
      splitGroups.set(key, list)
      continue
    }
    if (classifyGgufFileName(entry.path).runnable) singles.push(entry)
  }

  const variants: Array<Omit<HfModelFile, 'fit' | 'fitReason' | 'requiredGb' | 'recommended'>> = []
  for (const entry of singles) {
    const base = entry.path.split('/').pop() ?? entry.path
    const cls = classifyGgufFileName(entry.path)
    variants.push({
      id: entry.path,
      path: entry.path,
      fileName: base,
      quant: quantizationFromFileName(entry.path),
      sizeBytes: entry.size,
      sha256: entry.sha256,
      runnable: cls.runnable,
      kind: cls.kind,
      note: cls.message,
      parts: [{ path: entry.path, fileName: base, sizeBytes: entry.size, sha256: entry.sha256 }],
    })
  }
  for (const group of splitGroups.values()) {
    const parsed = group
      .map((entry) => ({ entry, split: parseSplitPart(entry.path) }))
      .filter((item): item is { entry: RawGgufEntry; split: GgufSplitPart } => Boolean(item.split))
    if (parsed.length === 0) continue
    const total = parsed[0]!.split.total
    const byIndex = new Map<number, RawGgufEntry>()
    for (const item of parsed) {
      if (item.split.total !== total || item.split.index < 1 || item.split.index > total) continue
      if (!byIndex.has(item.split.index)) byIndex.set(item.split.index, item.entry)
    }
    if (byIndex.size !== total) continue
    const ordered = Array.from({ length: total }, (_, index) => byIndex.get(index + 1)!)
    if (ordered.some((entry) => !entry)) continue
    const parts: HfDownloadPart[] = ordered.map((entry) => ({
      path: entry.path,
      fileName: entry.path.split('/').pop() ?? entry.path,
      sizeBytes: entry.size,
      sha256: entry.sha256,
    }))
    const sizeBytes = parts.reduce((sum, part) => sum + part.sizeBytes, 0)
    variants.push({
      id: parts[0]!.path,
      path: parts[0]!.path,
      fileName: parts[0]!.fileName,
      quant: quantizationFromFileName(parts[0]!.path),
      sizeBytes,
      sha256: null,
      runnable: true,
      kind: 'model',
      note: `${total} parts. Codeon downloads all parts and loads the first one.`,
      parts,
    })
  }

  const withFit: HfModelFile[] = variants.map((variant) => {
    const estimate = estimateRunMemory(variant.sizeBytes, variant.fileName)
    const fit = evaluateFit(variant.sizeBytes, estimate.requiredGb, hardware)
    return {
      ...variant,
      requiredGb: estimate.requiredGb,
      ...fit,
      recommended: false,
    }
  })
  const fitting = withFit.filter(
    (file) => (file.fit === 'good' || file.fit === 'tight') && !isLowQualityQuant(file.quant),
  )
  const bestGood = fitting.filter((file) => file.fit === 'good').sort((a, b) => b.sizeBytes - a.sizeBytes)[0]
  const bestTight = fitting.filter((file) => file.fit === 'tight').sort((a, b) => b.sizeBytes - a.sizeBytes)[0]
  const recommended = bestGood ?? bestTight
  if (recommended) recommended.recommended = true
  const fitRank: Record<LocalFit, number> = { good: 0, tight: 1, 'too-large': 2, 'no-disk': 3 }
  return withFit.sort(
    (a, b) =>
      Number(b.recommended) - Number(a.recommended) ||
      fitRank[a.fit ?? 'too-large'] - fitRank[b.fit ?? 'too-large'] ||
      a.sizeBytes - b.sizeBytes,
  )
}

function stripReadme(text: string): string {
  const withoutFrontMatter = text.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n?/, '').trim()
  const cleaned = withoutFrontMatter
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\r/g, '')
    .trim()
  return cleaned.length > 2600 ? `${cleaned.slice(0, 2600).replace(/\s+\S*$/, '')}…` : cleaned
}

async function fetchHfRepoDetail(repoInput: string, hardware: LocalHardwareInfo): Promise<HfRepoDetail> {
  const repoId = parseHuggingFaceRepoInput(repoInput)
  if (!repoId) throw new Error('Enter a Hugging Face repository link or an org/repo name.')
  const encodedRepo = repoId.split('/').map(encodeURIComponent).join('/')
  const repoResponse = await fetch(`https://huggingface.co/api/models/${encodedRepo}`, {
    headers: hfHeaders(),
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  }).catch((error) => {
    throw new Error(`Could not reach Hugging Face. Check your network connection. (${(error as Error).message})`)
  })
  if (repoResponse.status === 401) {
    throw new Error(
      'This repository was not found, or it is gated or private. Check the link, or accept its license on Hugging Face and try again.',
    )
  }
  if (repoResponse.status === 403) {
    throw new Error('This repository is gated or private. Accept its license on Hugging Face or use a public model.')
  }
  if (repoResponse.status === 404) throw new Error('This Hugging Face repository was not found.')
  if (!repoResponse.ok) throw new Error(`Hugging Face returned HTTP ${repoResponse.status} for this repository.`)
  const repoBody = (await repoResponse.json()) as Record<string, unknown>
  const repo = mapHfModel(repoBody)

  const treeResponse = await fetch(`https://huggingface.co/api/models/${encodedRepo}/tree/main?recursive=true`, {
    headers: hfHeaders(),
    signal: AbortSignal.timeout(25_000),
    redirect: 'error',
  }).catch((error) => {
    throw new Error(`Could not load files for this repository. (${(error as Error).message})`)
  })
  if (treeResponse.status === 401 || treeResponse.status === 403) {
    throw new Error('This repository is gated or private. Accept its license on Hugging Face or use a public model.')
  }
  if (!treeResponse.ok) throw new Error(`Hugging Face returned HTTP ${treeResponse.status} for the file list.`)
  const treeBody = (await treeResponse.json()) as unknown
  const tree = Array.isArray(treeBody) ? treeBody : []
  const entries: RawGgufEntry[] = []
  for (const raw of tree) {
    const item = raw as { type?: string; path?: string; size?: number; lfs?: { oid?: string; size?: number } }
    if (item.type !== 'file' || typeof item.path !== 'string' || !/\.gguf$/i.test(item.path)) continue
    const sha = typeof item.lfs?.oid === 'string' && /^[a-f0-9]{64}$/i.test(item.lfs.oid) ? item.lfs.oid.toLowerCase() : null
    entries.push({
      path: item.path,
      size: Number(item.lfs?.size ?? item.size ?? 0) || 0,
      sha256: sha,
    })
  }
  const files = buildRepoFiles(entries, hardware)
  let readme: string | null = null
  try {
    const readmeResponse = await fetch(`https://huggingface.co/${encodedRepo}/raw/main/README.md`, {
      headers: hfHeaders('text/plain'),
      signal: AbortSignal.timeout(10_000),
      redirect: 'follow',
    })
    if (readmeResponse.ok) {
      const text = await readmeResponse.text()
      if (text.trim()) readme = stripReadme(text)
    }
  } catch {
    // README is optional.
  }
  return { ...repo, readme, files }
}

async function readFilePrefix(filePath: string, length: number): Promise<Buffer> {
  const handle = await fsp.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(buf, offset, length - offset, offset)
      if (bytesRead <= 0) break
      offset += bytesRead
    }
    return offset === length ? buf : buf.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

async function getFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close(() => (port ? resolve(port) : reject(new Error('Could not find a free local port.'))))
    })
  })
}

function tailFile(filePath: string, maxChars = 900): string {
  try {
    const text = fs
      .readFileSync(filePath)
      .toString('utf8')
      .replace(/\x1b\[[0-9;]*m/g, '')
      .trim()
    return text.length > maxChars ? text.slice(-maxChars) : text
  } catch {
    return ''
  }
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve())
    stream.on('error', reject)
  })
  return hash.digest('hex')
}

async function probeHealth(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) })
    if (response.ok) {
      const text = await response.text().catch(() => '')
      if (!text || /"status"\s*:\s*"ok"/i.test(text) || !/loading/i.test(text)) return true
      return false
    }
    const text = await response.text().catch(() => '')
    if (response.status === 503 && /loading/i.test(text)) return false
  } catch {
    return false
  }
  return false
}

async function readRuntimeJson(url: string): Promise<Record<string, any> | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) })
    if (!response.ok) return null
    const value = (await response.json()) as unknown
    return value && typeof value === 'object' ? (value as Record<string, any>) : null
  } catch {
    return null
  }
}

const samePath = (left: string, right: string): boolean => {
  const a = path.resolve(left).replace(/\\/g, '/')
  const b = path.resolve(right).replace(/\\/g, '/')
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function stringList(...values: unknown[]): string[] {
  return values.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
}

/** llama.cpp can print more than 4 KB of loader output, so inspect the startup header at the top of the log. */
function readStartupRecord(logDir: string): string {
  const logPath = path.join(logDir, '..', 'logs', 'local-engine.log')
  try {
    const content = readFileSync(logPath, 'utf8')
    const marker = content.indexOf('[codeon] model=')
    return marker === -1 ? '' : content.slice(0, 256 * 1024)
  } catch {
    return ''
  }
}

/**
 * Confirm that the healthy local server really loaded the requested file. Never treat a healthy port as proof.
 * llama.cpp exposes the loaded file and alias in /props. Builds without those fields must still report the exact
 * alias in /v1/models; otherwise the switch fails closed.
 */
export async function verifyLoadedModel(
  port: number,
  model: LocalModelInfo,
  modelDir: string,
): Promise<{ detail: string; method: 'props' | 'models' }> {
  const root = `http://127.0.0.1:${port}`
  const props = await readRuntimeJson(`${root}/props`)
  if (props) {
    const paths = stringList(
      props.model_path,
      props.modelPath,
      props.default_generation_settings?.model,
      props.default_generation_settings?.model_path,
      props.settings?.model_path,
      props.model?.path,
    )
    const aliases = stringList(
      props.model_alias,
      props.modelAlias,
      props.alias,
      props.default_generation_settings?.model_alias,
      props.settings?.model_alias,
    )
    if (paths.length > 0 && !paths.some((value) => samePath(value, model.path))) {
      throw new Error(
        `The local engine loaded a different model file than ${model.fileName}. Stop the engine and try again.`,
      )
    }
    if (aliases.length > 0 && !aliases.includes(model.id)) {
      throw new Error(`The local engine reported the wrong model alias instead of ${model.id}.`)
    }
    if (paths.length > 0) return { detail: 'props:model_path', method: 'props' }
  }
  const listing = await readRuntimeJson(`${root}/v1/models`)
  const ids = Array.isArray(listing?.data)
    ? listing.data
        .map((item: any) => (typeof item === 'string' ? item : item?.id))
        .filter((value: unknown): value is string => typeof value === 'string' && value.length > 0)
    : []
  const startupRecord = readStartupRecord(modelDir)
  if (ids.length === 1 && ids[0] === model.id && startupRecord.includes(`[codeon] model=${model.path}`)) {
    return { detail: 'v1/models+startup-record', method: 'models' }
  }
  throw new Error(
    `The local engine did not confirm which model file it loaded for ${model.displayName}. Update llama.cpp or choose another local engine.`,
  )
}

function candidate(pathValue: string | undefined, kind: 'locally-uncensored' | 'llama.cpp'): EngineCandidate | null {
  if (!pathValue) return null
  const trimmed = pathValue.trim().replace(/^"|"$/g, '')
  if (!trimmed) return null
  try {
    const resolved = path.resolve(trimmed)
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null
    return {
      path: resolved,
      kind,
      name: kind === 'locally-uncensored' ? 'Locally Uncensored engine' : 'llama.cpp server',
    }
  } catch {
    return null
  }
}

function findLlamaInLmStudio(root: string): string | null {
  const target = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  if (!fs.existsSync(root)) return null
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  let visited = 0
  while (queue.length > 0 && visited < 800) {
    const current = queue.shift()!
    visited++
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current.dir, entry.name)
      if (entry.isFile() && entry.name.toLowerCase() === target.toLowerCase()) return full
      if (entry.isDirectory() && current.depth < 6 && !entry.name.startsWith('.')) {
        queue.push({ dir: full, depth: current.depth + 1 })
      }
    }
  }
  return null
}

async function findOnPath(names: string[]): Promise<string | null> {
  for (const name of names) {
    try {
      if (process.platform === 'win32') {
        const { stdout } = await execFileAsync('where.exe', [name], { timeout: 3000, windowsHide: true })
        const first = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find(Boolean)
        if (first && fs.existsSync(first)) return first
      } else {
        const { stdout } = await execFileAsync('which', [name], { timeout: 3000 })
        const first = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find(Boolean)
        if (first && fs.existsSync(first)) return first
      }
    } catch {
      // Not on PATH.
    }
  }
  return null
}

export class LocalModelsService {
  private readonly statePath: string
  private readonly logPath: string
  private downloads: LocalDownloadItem[] = []
  private readonly active = new Map<string, ActiveDownload>()
  private readonly headerCache = new Map<string, HeaderCacheEntry>()
  private hardwareCache: { value: LocalHardwareInfo; at: number } | null = null
  private engineCache: EngineCandidate | null | undefined = undefined
  private running: RunningEngine | null = null
  private loading: { modelId: string; child: ChildProcess | null; token: { cancelled: boolean } } | null = null
  private lastEngineError: string | null = null
  private initialized = false
  private shuttingDown = false

  constructor(private readonly options: LocalModelsOptions) {
    this.statePath = path.join(options.dataDir, 'local-models.json')
    this.logPath = path.join(options.logDir, 'local-engine.log')
  }

  private emit(event: string, data: unknown): void {
    try {
      this.options.emit(event, data)
    } catch {
      // Event delivery must never break a download.
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    await this.loadState()
  }

  private async loadState(): Promise<void> {
    try {
      if (!fs.existsSync(this.statePath)) return
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as { downloads?: unknown }
      const rawList = Array.isArray(parsed.downloads) ? parsed.downloads : []
      const out: LocalDownloadItem[] = []
      for (const raw of rawList) {
        const item = this.normalizeStoredDownload(raw)
        if (item) out.push(item)
      }
      for (const item of out) {
        if (item.status === 'downloading' || item.status === 'queued') {
          item.status = 'paused'
          for (const part of item.files) {
            if (part.status === 'downloading') part.status = 'pending'
          }
        }
        item.speedBps = 0
        item.etaSeconds = null
        if (item.status === 'completed') {
          const missing = await Promise.all(item.files.map(async (part) => !(await pathExists(part.destination))))
          if (missing.some(Boolean)) {
            item.status = 'failed'
            item.error = 'The downloaded file is missing. Download it again or remove this entry.'
          }
        }
      }
      this.downloads = out
    } catch {
      this.downloads = []
    }
  }

  private normalizeStoredDownload(raw: unknown): LocalDownloadItem | null {
    if (!raw || typeof raw !== 'object') return null
    const value = raw as Record<string, any>
    const repoId = typeof value.repoId === 'string' ? parseHuggingFaceRepoInput(value.repoId) : null
    if (!repoId || typeof value.id !== 'string' || !Array.isArray(value.files)) return null
    const files: LocalDownloadPart[] = value.files
      .map((part: any): LocalDownloadPart | null => {
        if (!part || typeof part !== 'object') return null
        if (typeof part.path !== 'string' || typeof part.destination !== 'string') return null
        const rel = sanitizeRelativeGgufPath(part.path)
        if (!rel) return null
        const sizeBytes = Number(part.sizeBytes) || 0
        const receivedBytes = Math.min(sizeBytes > 0 ? sizeBytes : Number.MAX_SAFE_INTEGER, Math.max(0, Number(part.receivedBytes) || 0))
        const status: LocalDownloadPartStatus =
          part.status === 'completed' || part.status === 'downloading' || part.status === 'pending' ? part.status : 'pending'
        return {
          path: rel,
          fileName: typeof part.fileName === 'string' ? part.fileName : rel.split('/').pop() || 'model.gguf',
          destination: String(part.destination),
          sizeBytes,
          receivedBytes: status === 'completed' ? Math.max(receivedBytes, sizeBytes) : receivedBytes,
          sha256: typeof part.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(part.sha256) ? part.sha256.toLowerCase() : null,
          status,
        }
      })
      .filter((part: LocalDownloadPart | null): part is LocalDownloadPart => Boolean(part))
    if (files.length === 0) return null
    const status: LocalDownloadStatus = ['queued', 'downloading', 'paused', 'completed', 'failed', 'cancelled'].includes(value.status)
      ? value.status
      : 'paused'
    const first = files[0]!
    const item: LocalDownloadItem = {
      id: value.id,
      repoId,
      label: typeof value.label === 'string' && value.label ? value.label : first.fileName,
      filePath: first.path,
      fileName: first.fileName,
      destination: first.destination,
      files,
      totalBytes: Number(value.totalBytes) || files.reduce((sum, part) => sum + part.sizeBytes, 0),
      receivedBytes: 0,
      speedBps: 0,
      etaSeconds: null,
      status,
      error: typeof value.error === 'string' ? value.error : null,
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
      ...(value.gguf && typeof value.gguf === 'object' ? { gguf: value.gguf as GgufClassification } : {}),
      ...(typeof value.requiredGb === 'number' ? { requiredGb: value.requiredGb } : {}),
      ...(value.fit ? { fit: value.fit as LocalFit } : {}),
    }
    this.recomputeTotals(item)
    return item
  }

  private saveState(): void {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true })
      fs.writeFileSync(this.statePath, `${JSON.stringify({ downloads: this.downloads }, null, 2)}\n`, 'utf8')
    } catch {
      // Persistence is best effort.
    }
  }

  private cloneDownload(item: LocalDownloadItem): LocalDownloadItem {
    return { ...item, files: item.files.map((part) => ({ ...part })) }
  }

  getDownloads(): LocalDownloadItem[] {
    return this.downloads.map((item) => this.cloneDownload(item))
  }

  private updateDownload(item: LocalDownloadItem, persist = true): void {
    item.updatedAt = new Date().toISOString()
    if (persist) this.saveState()
    this.emit('local.download', this.cloneDownload(item))
  }

  private recomputeTotals(item: LocalDownloadItem): void {
    let total = 0
    let received = 0
    for (const part of item.files) {
      total += part.sizeBytes
      received += part.status === 'completed' ? Math.max(part.sizeBytes, part.receivedBytes) : part.receivedBytes
    }
    item.totalBytes = total
    item.receivedBytes = received
  }

  async getHardware(force = false): Promise<LocalHardwareInfo> {
    const modelDir = path.resolve(this.options.getModelDir())
    if (!force && this.hardwareCache && Date.now() - this.hardwareCache.at < 60_000) {
      return { ...this.hardwareCache.value, modelDir }
    }
    const cpus = os.cpus()
    const gpu = await detectGpu()
    const totalRamGb = round1(os.totalmem() / GiB)
    const freeRamGb = round1(os.freemem() / GiB)
    const usableMemoryGb =
      gpu && !gpu.unified && gpu.vramGb
        ? round1(gpu.vramGb * 0.85 + Math.max(0, Math.min(totalRamGb * 0.55, freeRamGb + 1)))
        : round1(Math.max(1, Math.min(totalRamGb * 0.72, freeRamGb + 2)))
    const value: LocalHardwareInfo = {
      os: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      platform: process.platform,
      cpuModel: cpus[0]?.model?.trim() ?? 'Unknown CPU',
      cpuCores: cpus.length,
      totalRamGb,
      freeRamGb,
      gpuName: gpu.name,
      gpuVramGb: gpu.vramGb,
      gpuUnified: gpu.unified,
      usableMemoryGb,
      freeDiskGb: await freeDiskGbAt(modelDir),
      modelDir,
    }
    this.hardwareCache = { value, at: Date.now() }
    return { ...value }
  }

  async search(query: string, limit = 30): Promise<HfModelSummary[]> {
    return searchHuggingFace(query, limit)
  }

  async repo(repoInput: string, forceHardware = false): Promise<HfRepoDetail> {
    const hardware = await this.getHardware(forceHardware)
    return fetchHfRepoDetail(repoInput, hardware)
  }

  private async inspectHeader(filePath: string, size: number, mtimeMs: number): Promise<HeaderCacheEntry> {
    const cached = this.headerCache.get(filePath)
    if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached
    let metadata: GgufMetadata | null = null
    let error: string | null = null
    try {
      const initial = 8 * MiB
      const ceiling = Math.min(size, 64 * MiB)
      let length = Math.min(size, initial)
      for (;;) {
        const buf = await readFilePrefix(filePath, length)
        try {
          metadata = parseGgufBuffer(buf)
          error = null
          break
        } catch (err) {
          const message = (err as Error).message || 'Could not read GGUF metadata.'
          const truncated = err instanceof GgufParseError && /truncated/i.test(message)
          if (truncated && length < ceiling) {
            length = Math.min(ceiling, Math.max(length * 2, 16 * MiB))
            continue
          }
          metadata = null
          error = message
          break
        }
      }
    } catch (err) {
      metadata = null
      error = (err as Error).message || 'Could not read GGUF metadata.'
    }
    const entry: HeaderCacheEntry = { size, mtimeMs, metadata, error }
    this.headerCache.set(filePath, entry)
    return entry
  }

  private async listGgufPaths(dir: string): Promise<string[]> {
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new Error(`Could not read the model folder: ${(error as Error).message}`)
    }
    const files: string[] = []
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isFile() && /\.gguf$/i.test(entry.name) && !/\.part$/i.test(entry.name)) {
        files.push(full)
      } else if (entry.isDirectory() && !entry.name.startsWith('.')) {
        try {
          const nested = await fsp.readdir(full, { withFileTypes: true })
          for (const child of nested) {
            if (child.isFile() && /\.gguf$/i.test(child.name) && !/\.part$/i.test(child.name)) {
              files.push(path.join(full, child.name))
            }
          }
        } catch {
          // Skip unreadable subfolders.
        }
      }
    }
    return files
  }

  clearCache(): void {
    this.headerCache.clear()
    this.hardwareCache = null
  }

  async scanModels(forceHardware = false): Promise<LocalModelInfo[]> {
    const modelDir = path.resolve(this.options.getModelDir())
    const hardware = await this.getHardware(forceHardware)
    const allPaths = await this.listGgufPaths(modelDir)
    const paths: Array<{ primary: string; companions: string[]; split: GgufSplitPart | null }> = []
    for (const filePath of allPaths) {
      const base = path.basename(filePath)
      const split = parseSplitPart(base)
      if (split) {
        if (split.index !== 1) continue
        const companions: string[] = []
        let complete = true
        for (let i = 1; i <= split.total; i++) {
          const companion = path.join(path.dirname(filePath), splitPartName(split, i))
          if (!(await pathExists(companion))) {
            complete = false
            break
          }
          companions.push(companion)
        }
        if (!complete) continue
        paths.push({ primary: filePath, companions, split })
      } else {
        paths.push({ primary: filePath, companions: [], split: null })
      }
    }
    // Assign deterministic IDs from paths before sorting by recency.
    paths.sort((a, b) => a.primary.localeCompare(b.primary))
    const usedIds = new Map<string, number>()
    const pending: LocalModelInfo[] = []
    for (const entry of paths) {
      const primaryStat = await fileStat(entry.primary)
      if (!primaryStat || !primaryStat.isFile() || primaryStat.size <= 0) continue
      let totalSize = 0
      if (entry.companions.length > 0) {
        let complete = true
        for (const companion of entry.companions) {
          const st = await fileStat(companion)
          if (!st || !st.isFile()) {
            complete = false
            break
          }
          totalSize += st.size
        }
        if (!complete) continue
      } else {
        totalSize = primaryStat.size
      }
      const inspected = await this.inspectHeader(entry.primary, primaryStat.size, primaryStat.mtimeMs)
      if (inspected.error || !inspected.metadata) continue
      const classification = classifyGguf(inspected.metadata, path.basename(entry.primary), {
        splitComplete: Boolean(entry.split),
      })
      if (!classification.runnable) continue
      const baseName = path.basename(entry.primary)
      const count = usedIds.get(baseName.toLowerCase()) ?? 0
      usedIds.set(baseName.toLowerCase(), count + 1)
      let id = baseName
      if (count > 0) {
        const stem = baseName.replace(/\.gguf$/i, '')
        id = `${stem}-${shortPathHash(entry.primary)}.gguf`
      }
      const fileName = baseName
      const estimate = estimateRunMemory(totalSize, fileName)
      const fit = evaluateFit(totalSize, estimate.requiredGb, hardware)
      const contextLength = inspected.metadata.contextLength
      const contextTokens = chooseContext(contextLength)
      const rawTemplate = inspected.metadata.raw['tokenizer.chat_template']
      const chatTemplate = typeof rawTemplate === 'string' ? rawTemplate : ''
      const architecture = inspected.metadata.architecture
      const qwen35 =
        /^qwen3\.?5$/i.test(architecture ?? '') ||
        /qwen3\.5/i.test(`${fileName} ${inspected.metadata.name ?? ''}`)
      const supportsThinking = qwen35 || /\benable_thinking\b/.test(chatTemplate)
      const source =
        this.downloads.find(
          (item) =>
            item.status === 'completed' &&
            item.files.length > 0 &&
            path.resolve(item.files[0]!.destination) === path.resolve(entry.primary),
        )?.repoId ?? null
      const model: LocalModelInfo = {
        id,
        fileName,
        path: entry.primary,
        displayName: displayNameFor(inspected.metadata, fileName),
        sizeBytes: totalSize,
        quantization: inspected.metadata.quantization ?? quantizationFromFileName(fileName) ?? null,
        architecture,
        contextLength,
        contextTokens,
        layers: inspected.metadata.blockCount,
        modifiedAt: primaryStat.mtimeMs,
        requiredGb: estimate.requiredGb,
        paramsB: estimate.paramsB,
        ...fit,
        source,
        parts: entry.split?.total ?? 1,
        supportsThinking,
        qwen35,
      }
      pending.push(model)
    }
    return pending.sort((a, b) => b.modifiedAt - a.modifiedAt || a.displayName.localeCompare(b.displayName))
  }

  async findModel(id: string): Promise<LocalModelInfo | null> {
    const models = await this.scanModels()
    return models.find((model) => model.id === id) ?? null
  }

  private async reconcileCompletedDownloads(): Promise<void> {
    for (const item of this.downloads) {
      if (item.status !== 'completed') continue
      const missing = await Promise.all(item.files.map(async (part) => !(await pathExists(part.destination))))
      if (!missing.some(Boolean)) continue
      item.status = 'failed'
      item.error = 'The downloaded file is missing from disk. Download it again or remove this entry.'
      item.speedBps = 0
      item.etaSeconds = null
      this.updateDownload(item)
    }
  }

  /** Drop download history that points outside the active model folder. Files on disk are left alone. */
  forgetDownloadsOutside(modelDir: string): void {
    const root = path.resolve(modelDir)
    const kept = this.downloads.filter((item) =>
      item.files.every((part) => {
        const destination = path.resolve(part.destination)
        return destination === root || destination.startsWith(`${root}${path.sep}`)
      }),
    )
    if (kept.length === this.downloads.length) return
    this.downloads = kept
    this.saveState()
  }

  async status(refresh = false): Promise<LocalStatus> {
    await this.reconcileCompletedDownloads()
    const hardware = await this.getHardware(refresh)
    const [models, engine] = await Promise.all([this.scanModels(refresh), this.getEngineInfo(refresh)])
    return {
      hardware,
      engine,
      models,
      downloads: this.getDownloads(),
      modelDir: hardware.modelDir,
    }
  }

  private async discoverEngine(): Promise<EngineCandidate | null> {
    const env = process.env
    const candidates: Array<{ path: string; kind: 'locally-uncensored' | 'llama.cpp' }> = []
    const add = (value: string | undefined, kind: 'locally-uncensored' | 'llama.cpp'): void => {
      if (value) candidates.push({ path: value, kind })
    }
    add(env.CODEON_LLAMA_SERVER, 'llama.cpp')
    add(env.CODEON_LU_SERVER, 'locally-uncensored')
    if (process.platform === 'win32') {
      const programFiles = env.ProgramFiles || 'C:\\Program Files'
      const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
      const localAppData = env.LOCALAPPDATA || ''
      const userProfile = env.USERPROFILE || ''
      add(path.join(programFiles, 'Locally Uncensored', 'lu-llama-server.exe'), 'locally-uncensored')
      add(path.join(programFilesX86, 'Locally Uncensored', 'lu-llama-server.exe'), 'locally-uncensored')
      if (localAppData) {
        add(path.join(localAppData, 'Programs', 'Locally Uncensored', 'lu-llama-server.exe'), 'locally-uncensored')
        add(path.join(localAppData, 'Locally Uncensored', 'lu-llama-server.exe'), 'locally-uncensored')
        add(path.join(localAppData, 'Programs', 'llama.cpp', 'llama-server.exe'), 'llama.cpp')
      }
      add(path.join(programFiles, 'llama.cpp', 'llama-server.exe'), 'llama.cpp')
      if (userProfile) {
        add(path.join(userProfile, 'llama.cpp', 'llama-server.exe'), 'llama.cpp')
        add(path.join(userProfile, 'llama.cpp', 'build', 'bin', 'Release', 'llama-server.exe'), 'llama.cpp')
        const lmStudio = findLlamaInLmStudio(path.join(userProfile, '.lmstudio', 'extensions', 'backends'))
        if (lmStudio) add(lmStudio, 'llama.cpp')
      }
    } else {
      add('/opt/homebrew/bin/llama-server', 'llama.cpp')
      add('/usr/local/bin/llama-server', 'llama.cpp')
      add('/usr/bin/llama-server', 'llama.cpp')
      add(path.join(env.HOME || '', 'llama.cpp', 'build', 'bin', 'llama-server'), 'llama.cpp')
      add('/Applications/Locally Uncensored.app/Contents/MacOS/lu-llama-server', 'locally-uncensored')
    }
    for (const item of candidates) {
      const found = candidate(item.path, item.kind)
      if (found) return found
    }
    const onPath = await findOnPath(
      process.platform === 'win32' ? ['lu-llama-server.exe', 'llama-server.exe', 'llama-server'] : ['llama-server', 'lu-llama-server'],
    )
    if (!onPath) return null
    const kind = /lu-llama-server/i.test(path.basename(onPath)) ? 'locally-uncensored' : 'llama.cpp'
    return {
      path: path.resolve(onPath),
      kind,
      name: kind === 'locally-uncensored' ? 'Locally Uncensored engine' : 'llama.cpp server',
    }
  }

  private async ensureEngineCandidate(refresh = false): Promise<EngineCandidate | null> {
    if (refresh || this.engineCache === undefined) this.engineCache = await this.discoverEngine()
    return this.engineCache
  }

  get runningBaseUrl(): string | null {
    return this.running?.baseUrl ?? null
  }

  async getEngineInfo(refresh = false): Promise<LocalEngineInfo> {
    const engine = await this.ensureEngineCandidate(refresh)
    return {
      found: Boolean(engine),
      name: engine?.name ?? null,
      path: engine?.path ?? null,
      kind: engine?.kind ?? null,
      runningModelId: this.running?.modelId ?? null,
      runningPort: this.running?.port ?? null,
      runningModelPath: this.running?.receipt.runtime.modelPath ?? null,
      runningModelBuild: this.running?.receipt.runtime.modelBuild ?? null,
      runningInstanceId: this.running?.receipt.runtime.instanceId ?? null,
      loadingModelId: this.loading?.modelId ?? null,
      error: this.lastEngineError,
    }
  }

  private async emitEngine(): Promise<void> {
    this.emit('local.engine', await this.getEngineInfo(false))
  }

  private killProcessTree(child: ChildProcess): void {
    if (!child.pid) {
      try {
        child.kill()
      } catch {
        // ignore
      }
      return
    }
    if (process.platform === 'win32') {
      try {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      } catch {
        // Fall through to child.kill.
      }
    }
    try {
      child.kill()
    } catch {
      // ignore
    }
  }

  private async waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
    if (child.exitCode !== null) return
    await new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        resolve()
      }
      child.once('exit', finish)
      setTimeout(finish, timeoutMs)
    })
  }

  async invalidateRunning(): Promise<void> {
    await this.stopRunning()
    this.clearCache()
    await this.emitEngine()
  }

  private async stopRunning(): Promise<void> {
    const current = this.running
    this.running = null
    if (!current) return
    this.killProcessTree(current.child)
    await this.waitForExit(current.child, 2500)
  }

  get runningReceipt(): RuntimeReceipt | null {
    return this.running?.receipt ?? null
  }

  async ensureEngine(model: LocalModelInfo): Promise<{ baseUrl: string; port: number; receipt: RuntimeReceipt }> {
    if (this.shuttingDown) throw new Error('Codeon is closing.')
    if (!(await pathExists(model.path))) {
      throw new Error('The model file is missing from disk. Download it again or choose another model.')
    }
    if (this.running && this.running.modelId === model.id && this.running.child.exitCode === null) {
      if (await probeHealth(this.running.port)) {
        try {
          await verifyLoadedModel(this.running.port, model, this.options.logDir)
          this.running.receipt = { ...this.running.receipt, verifiedAt: Date.now() }
          return { baseUrl: this.running.baseUrl, port: this.running.port, receipt: this.running.receipt }
        } catch {
          await this.stopRunning()
        }
      } else {
        await this.stopRunning()
      }
    }
    if (this.loading) {
      throw new Error(`The local engine is already loading ${this.loading.modelId}. Wait for it or stop it first.`)
    }
    const token = { cancelled: false }
    const loading = { modelId: model.id, child: null as ChildProcess | null, token }
    this.loading = loading
    this.lastEngineError = null
    await this.emitEngine()
    let child: ChildProcess | null = null
    let logStream: fs.WriteStream | null = null
    try {
      const engine = await this.ensureEngineCandidate(false)
      if (!engine) {
        throw new Error(
          'No local engine was found. Install Locally Uncensored or llama.cpp (llama-server) to run downloaded models.',
        )
      }
      await this.stopRunning()
      if (token.cancelled) throw new Error('Local model loading was stopped.')
      const port = await getFreeLoopbackPort()
      const args = localEngineArgs(model, port)
      await fsp.mkdir(this.options.logDir, { recursive: true })
      try {
        fs.writeFileSync(
          this.logPath,
          `[codeon] engine=${engine.path}\n[codeon] model=${model.path}\n[codeon] args=${args.join(' ')}\n`,
          'utf8',
        )
        logStream = fs.createWriteStream(this.logPath, { flags: 'a' })
      } catch {
        logStream = null
      }
      if (token.cancelled) throw new Error('Local model loading was stopped.')
      child = spawn(engine.path, args, {
        cwd: path.dirname(engine.path),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, NO_COLOR: '1' },
      })
      loading.child = child
      const appendLog = (chunk: Buffer): void => {
        try {
          logStream?.write(chunk)
        } catch {
          // Logging is best effort.
        }
      }
      child.stdout?.on('data', appendLog)
      child.stderr?.on('data', appendLog)
      let spawnError: Error | null = null
      let exited = false
      let exitCode: number | null = null
      child.once('error', (error) => {
        spawnError = error
        exited = true
      })
      child.once('exit', (code) => {
        exited = true
        exitCode = code
        if (this.running?.child === child) {
          this.running = null
          void this.emitEngine()
        }
        logStream?.end()
      })
      const deadline = Date.now() + 180_000
      for (;;) {
        if (token.cancelled) throw new Error('Local model loading was stopped.')
        if (spawnError) throw spawnError
        if (exited) {
          const tail = tailFile(this.logPath)
          throw new Error(
            `The local engine stopped while loading the model (exit code ${exitCode ?? 'unknown'}).${tail ? ` ${tail}` : ''}`,
          )
        }
        if (await probeHealth(port)) break
        if (Date.now() > deadline) {
          throw new Error('The model did not finish loading within 3 minutes. It may be too large for this computer.')
        }
        await delay(450)
      }
      if (token.cancelled) throw new Error('Local model loading was stopped.')
      const verified = await verifyLoadedModel(port, model, this.options.logDir)
      const baseUrl = `http://127.0.0.1:${port}/v1`
      const startedAt = Date.now()
      const instanceId = randomUUID()
      const receipt = localReceipt(
        { providerID: LOCAL_MODELS_PROVIDER_ID, id: model.id },
        { providerID: LOCAL_MODELS_PROVIDER_ID, id: model.id },
        {
          enginePath: engine.path,
          engineName: engine.name,
          modelPath: model.path,
          modelBuild: localModelBuild(model),
          alias: model.id,
          instanceId,
          pid: child.pid,
          port,
          startedAt,
        },
      )
      receipt.verification = 'runtime-descriptor'
      this.running = { child, modelId: model.id, port, baseUrl, receipt }
      this.loading = null
      this.lastEngineError = null
      this.emit('local.engine', await this.getEngineInfo(false))
      void verified
      return { baseUrl, port, receipt }
    } catch (error) {
      if (this.loading === loading) this.loading = null
      const cancelled = token.cancelled
      if (child) {
        this.killProcessTree(child)
        await this.waitForExit(child, 1500)
      }
      logStream?.end()
      if (cancelled) {
        this.lastEngineError = null
        await this.emitEngine()
        throw new Error('Local model loading was stopped.')
      }
      const message = error instanceof Error ? error.message : String(error)
      this.lastEngineError = message
      await this.emitEngine()
      throw error instanceof Error ? error : new Error(message)
    }
  }

  async stopEngine(): Promise<void> {
    const loading = this.loading
    if (loading) {
      loading.token.cancelled = true
      this.loading = null
      if (loading.child) {
        this.killProcessTree(loading.child)
        await this.waitForExit(loading.child, 2500)
      }
    }
    await this.stopRunning()
    this.lastEngineError = null
    await this.emitEngine()
  }

  private async resolveSingleDestination(modelDir: string, part: HfDownloadPart, repoId: string): Promise<string> {
    const fileName = sanitizeModelFileName(part.fileName)
    const direct = path.join(modelDir, fileName)
    const existing = await fileStat(direct)
    if (!existing) return direct
    if (part.sizeBytes > 0 && existing.isFile() && existing.size === part.sizeBytes) return direct
    const stem = fileName.replace(/\.gguf$/i, '')
    const suffix = shortPathHash(`${repoId}:${part.path}`)
    let candidatePath = path.join(modelDir, `${stem}-${suffix}.gguf`)
    let counter = 2
    for (;;) {
      const other = await fileStat(candidatePath)
      if (!other) return candidatePath
      if (part.sizeBytes > 0 && other.isFile() && other.size === part.sizeBytes) return candidatePath
      candidatePath = path.join(modelDir, `${stem}-${suffix}-${counter++}.gguf`)
    }
  }

  private async resolveSplitDestinations(
    modelDir: string,
    parts: HfDownloadPart[],
    repoId: string,
  ): Promise<Array<{ part: HfDownloadPart; destination: string }>> {
    const first = parseSplitPart(parts[0]!.fileName)!
    const rawDirName = path.basename(first.prefix).replace(/[^a-zA-Z0-9._()\-+ ]/g, '_').trim().slice(0, 100) || 'split-model'
    const tryFolder = async (folderName: string): Promise<Array<{ part: HfDownloadPart; destination: string }> | null> => {
      const folder = path.join(modelDir, folderName)
      const out: Array<{ part: HfDownloadPart; destination: string }> = []
      let compatible = true
      for (const part of parts) {
        const dest = path.join(folder, sanitizeModelFileName(part.fileName))
        out.push({ part, destination: dest })
        const existing = await fileStat(dest)
        if (existing && part.sizeBytes > 0 && existing.size !== part.sizeBytes) compatible = false
      }
      if (!compatible) return null
      return out
    }
    const direct = await tryFolder(rawDirName)
    if (direct) return direct
    const suffix = shortPathHash(`${repoId}:${first.prefix}`)
    let folderName = `${rawDirName}-${suffix}`
    let counter = 2
    for (;;) {
      const found = await tryFolder(folderName)
      if (found) return found
      folderName = `${rawDirName}-${suffix}-${counter++}`
    }
  }

  private normalizeRequestedParts(rawFiles: unknown): HfDownloadPart[] {
    if (!Array.isArray(rawFiles)) throw new Error('Choose a model file to download.')
    if (rawFiles.length === 0) throw new Error('Choose a model file to download.')
    if (rawFiles.length > 32) throw new Error('This model has too many parts to download.')
    const parts: HfDownloadPart[] = []
    for (const raw of rawFiles) {
      const item = raw as { path?: unknown; filePath?: unknown; sizeBytes?: unknown; sha256?: unknown }
      const rel = sanitizeRelativeGgufPath(String(item?.path ?? item?.filePath ?? ''))
      if (!rel) throw new Error('That model file path is not valid.')
      if (isAuxiliaryGgufPath(rel)) throw new Error('This file is not a standalone chat model.')
      const base = rel.split('/').pop() ?? 'model.gguf'
      const fileName = sanitizeModelFileName(base)
      const sizeBytes = Math.max(0, Math.floor(Number(item.sizeBytes) || 0))
      const sha256 =
        typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(item.sha256) ? item.sha256.toLowerCase() : null
      parts.push({ path: rel, fileName, sizeBytes, sha256 })
    }
    const splitParts = parts.map((part) => parseSplitPart(part.path))
    const hasSplit = splitParts.some(Boolean)
    if (hasSplit) {
      if (!splitParts.every(Boolean)) throw new Error('This download has an incomplete set of split model files.')
      const first = splitParts[0]!
      const sameGroup = splitParts.every(
        (split) => split && split.total === first.total && split.prefix === first.prefix,
      )
      if (!sameGroup) throw new Error('These split model files do not belong together.')
      const ordered = [...parts].sort((a, b) => parseSplitPart(a.path)!.index - parseSplitPart(b.path)!.index)
      for (let i = 0; i < first.total; i++) {
        if (parseSplitPart(ordered[i]!.path)!.index !== i + 1) {
          throw new Error(`This split model is missing part ${i + 1} of ${first.total}.`)
        }
      }
      if (ordered.length !== first.total) throw new Error('This split model is missing some parts.')
      return ordered
    }
    if (parts.length !== 1) throw new Error('Choose one model file to download.')
    const cls = classifyGgufFileName(parts[0]!.path)
    if (!cls.runnable) throw new Error(cls.message)
    return parts
  }

  async startDownload(params: Record<string, any>): Promise<LocalDownloadItem> {
    const repoId = parseHuggingFaceRepoInput(String(params.repoId ?? ''))
    if (!repoId) throw new Error('Invalid Hugging Face repository.')
    const parts = this.normalizeRequestedParts(params.files)
    const existing = this.downloads.find((item) => item.repoId === repoId && item.filePath === parts[0]!.path)
    if (existing) {
      if (existing.status === 'downloading' || existing.status === 'queued' || existing.status === 'paused') {
        return this.cloneDownload(existing)
      }
      if (existing.status === 'failed') return this.resumeDownload(existing.id)
      if (existing.status === 'completed') {
        const exists = await Promise.all(existing.files.map(async (part) => pathExists(part.destination)))
        if (exists.every(Boolean)) return this.cloneDownload(existing)
      }
      if (existing.status === 'cancelled') {
        await this.removeDownloadEntry(existing.id, false)
      }
    }
    const modelDir = path.resolve(this.options.getModelDir())
    await fsp.mkdir(modelDir, { recursive: true })
    const freeDiskGb = await freeDiskGbAt(modelDir)
    const knownTotal = parts.reduce((sum, part) => sum + part.sizeBytes, 0)
    if (knownTotal > 0 && freeDiskGb > 0 && knownTotal + 256 * MiB > freeDiskGb * GiB) {
      throw new Error(
        `Not enough disk space. This download needs ${formatBytesShort(knownTotal)}, but the model drive has ${freeDiskGb} GB free.`,
      )
    }
    const split = parseSplitPart(parts[0]!.path) !== null
    const planned = split
      ? await this.resolveSplitDestinations(modelDir, parts, repoId)
      : [{ part: parts[0]!, destination: await this.resolveSingleDestination(modelDir, parts[0]!, repoId) }]
    const now = new Date().toISOString()
    const fileParts: LocalDownloadPart[] = planned.map(({ part, destination }) => ({
      path: part.path,
      fileName: part.fileName,
      destination,
      sizeBytes: part.sizeBytes,
      receivedBytes: 0,
      sha256: part.sha256,
      status: 'pending' as const,
    }))
    const label = typeof params.label === 'string' && params.label.trim() ? params.label.trim().slice(0, 80) : parts[0]!.fileName
    const item: LocalDownloadItem = {
      id: randomUUID(),
      repoId,
      label,
      filePath: parts[0]!.path,
      fileName: parts[0]!.fileName,
      destination: fileParts[0]!.destination,
      files: fileParts,
      totalBytes: knownTotal,
      receivedBytes: 0,
      speedBps: 0,
      etaSeconds: null,
      status: 'queued',
      error: null,
      createdAt: now,
      updatedAt: now,
      ...(typeof params.requiredGb === 'number' && Number.isFinite(params.requiredGb) ? { requiredGb: params.requiredGb } : {}),
      ...(typeof params.fit === 'string' ? { fit: params.fit as LocalFit } : {}),
    }
    this.downloads.unshift(item)
    this.saveState()
    this.emit('local.download', this.cloneDownload(item))
    void this.runDownload(item, false)
    return this.cloneDownload(item)
  }

  private async touchedPathsForItem(item: LocalDownloadItem): Promise<string[]> {
    return item.files.flatMap((part) => [part.destination, `${part.destination}.part`])
  }

  private async deleteItemFiles(item: LocalDownloadItem): Promise<void> {
    for (const target of await this.touchedPathsForItem(item)) {
      if (await pathExists(target)) await unlinkQuietly(target)
    }
    // Remove empty folders created for split models.
    const modelDir = path.resolve(this.options.getModelDir())
    const dirs = new Set(item.files.map((part) => path.dirname(part.destination)))
    for (const dir of dirs) {
      if (path.resolve(dir) === modelDir) continue
      if (!dir.startsWith(`${modelDir}${path.sep}`)) continue
      await fsp.rmdir(dir).catch(() => undefined)
    }
  }

  private async removeDownloadEntry(id: string, deleteFiles: boolean): Promise<LocalDownloadItem | null> {
    const active = this.active.get(id)
    if (active) {
      active.intent = 'cancel'
      active.controller.abort()
      await active.done.catch(() => undefined)
    }
    const index = this.downloads.findIndex((item) => item.id === id)
    if (index === -1) return null
    const [item] = this.downloads.splice(index, 1)
    if (!item) return null
    if (deleteFiles) await this.deleteItemFiles(item)
    this.saveState()
    return item
  }

  async resumeDownload(id: string): Promise<LocalDownloadItem> {
    const item = this.downloads.find((candidate) => candidate.id === id)
    if (!item) throw new Error('Download not found.')
    if (item.status === 'completed') return this.cloneDownload(item)
    if (this.active.has(id)) return this.cloneDownload(item)
    item.status = 'queued'
    item.error = null
    item.speedBps = 0
    item.etaSeconds = null
    this.updateDownload(item)
    void this.runDownload(item, true)
    return this.cloneDownload(item)
  }

  pauseDownload(id: string): LocalDownloadItem | null {
    const active = this.active.get(id)
    if (active) {
      active.intent = 'pause'
      active.controller.abort()
    } else {
      const item = this.downloads.find((candidate) => candidate.id === id)
      if (item && (item.status === 'downloading' || item.status === 'queued')) {
        item.status = 'paused'
        item.speedBps = 0
        item.etaSeconds = null
        this.updateDownload(item)
      }
    }
    return this.getDownloads().find((item) => item.id === id) ?? null
  }

  async cancelDownload(id: string): Promise<LocalDownloadItem | null> {
    const active = this.active.get(id)
    if (active) {
      active.intent = 'cancel'
      active.controller.abort()
      await active.done.catch(() => undefined)
      return this.getDownloads().find((item) => item.id === id) ?? null
    }
    const item = this.downloads.find((candidate) => candidate.id === id)
    if (!item) return null
    if (item.status === 'completed') return this.cloneDownload(item)
    await this.deleteItemFiles(item)
    for (const part of item.files) {
      part.status = 'pending'
      part.receivedBytes = 0
      part.sizeBytes = part.sizeBytes || 0
    }
    item.status = 'cancelled'
    item.speedBps = 0
    item.etaSeconds = null
    item.error = null
    this.recomputeTotals(item)
    this.updateDownload(item)
    return this.cloneDownload(item)
  }

  async removeDownload(id: string): Promise<void> {
    await this.removeDownloadEntry(id, true)
    this.emit('local.library', {})
  }

  async removeLocalModel(id: string): Promise<void> {
    const model = await this.findModel(id)
    if (!model) throw new Error('That local model was not found.')
    if (this.running?.modelId === id || this.loading?.modelId === id) await this.stopEngine()
    const modelDir = path.resolve(this.options.getModelDir())
    const target = path.resolve(model.path)
    if (target !== modelDir && !target.startsWith(`${modelDir}${path.sep}`)) {
      throw new Error('The model file is outside the model folder.')
    }
    const pathsToDelete = new Set<string>([target])
    const split = parseSplitPart(path.basename(target))
    if (split && split.total > 1) {
      for (let i = 1; i <= split.total; i++) {
        pathsToDelete.add(path.join(path.dirname(target), splitPartName(split, i)))
      }
    }
    for (const filePath of pathsToDelete) {
      await unlinkQuietly(filePath)
      this.headerCache.delete(filePath)
    }
    const parent = path.dirname(target)
    if (parent !== modelDir && parent.startsWith(`${modelDir}${path.sep}`)) {
      await fsp.rmdir(parent).catch(() => undefined)
    }
    this.downloads = this.downloads.filter((item) => !item.files.some((part) => pathsToDelete.has(path.resolve(part.destination))))
    this.saveState()
    this.emit('local.library', {})
  }

  private async runDownload(item: LocalDownloadItem, resume: boolean): Promise<void> {
    const controller = new AbortController()
    const active: ActiveDownload = { controller, intent: 'running', done: Promise.resolve() }
    const task = this.executeDownload(item, active, resume).finally(() => {
      if (this.active.get(item.id) === active) this.active.delete(item.id)
    })
    active.done = task
    this.active.set(item.id, active)
    await task
  }

  private async executeDownload(item: LocalDownloadItem, active: ActiveDownload, resume: boolean): Promise<void> {
    let fd: fsp.FileHandle | null = null
    try {
      item.status = 'downloading'
      item.error = null
      item.updatedAt = new Date().toISOString()
      this.saveState()
      this.emit('local.download', this.cloneDownload(item))

      let completedBytes = 0
      for (const part of item.files) {
        const existing = await fileStat(part.destination)
        if (existing?.isFile() && existing.size > 0) {
          const sizeMatches = part.sizeBytes <= 0 || existing.size === part.sizeBytes
          if (sizeMatches) {
            if (part.sha256) {
              const actual = await hashFile(part.destination)
              if (actual !== part.sha256) {
                throw new Error(`A different file already exists at ${part.destination}. Remove or rename it first.`)
              }
            }
            part.status = 'completed'
            part.receivedBytes = existing.size
            if (part.sizeBytes <= 0) part.sizeBytes = existing.size
            completedBytes += part.sizeBytes
            continue
          }
          throw new Error(`A different file already exists at ${part.destination}. Remove or rename it first.`)
        }
        part.status = 'pending'
        part.receivedBytes = 0
      }
      item.receivedBytes = completedBytes
      this.recomputeTotals(item)
      this.updateDownload(item)

      for (const part of item.files) {
        if (part.status === 'completed') continue
        const partPath = `${part.destination}.part`
        let startOffset = 0
        if (resume) {
          const partial = await fileStat(partPath)
          if (partial?.isFile() && partial.size > 0) startOffset = partial.size
        }
        const headers: Record<string, string> = {
          accept: 'application/octet-stream, */*',
          'accept-encoding': 'identity',
          'user-agent': 'Codeon/0.1 (local models)',
        }
        if (startOffset > 0) headers.Range = `bytes=${startOffset}-`
        const response = await fetch(hfDownloadUrl(item.repoId, part.path), {
          headers,
          signal: active.controller.signal,
          redirect: 'follow',
        })
        if (response.status === 416 && startOffset > 0) {
          await response.body?.cancel().catch(() => undefined)
          if (part.sizeBytes > 0 && startOffset === part.sizeBytes) {
            if (part.sha256 && (await hashFile(partPath)) !== part.sha256) {
              await unlinkQuietly(partPath)
              throw new Error('SHA-256 check failed. The partial file was removed. Start the download again.')
            }
            await fsp.rename(partPath, part.destination)
            part.status = 'completed'
            part.receivedBytes = startOffset
            this.recomputeTotals(item)
            this.updateDownload(item)
            continue
          }
          throw new Error('The server rejected the resume request. Cancel and start the download again.')
        }
        if (!response.ok && response.status !== 206) {
          await response.body?.cancel().catch(() => undefined)
          if (response.status === 401 || response.status === 403) {
            throw new Error('This model is gated or private. Accept its license on Hugging Face or choose a public model.')
          }
          if (response.status === 404) throw new Error('The model file was not found on Hugging Face.')
          throw new Error(`Download failed with HTTP ${response.status}.`)
        }
        const contentLength = Number(response.headers.get('content-length') ?? 0) || 0
        const contentRange = response.headers.get('content-range')
        const rangeTotal = contentRange?.match(/\/(\d+)\s*$/)?.[1]
        const totalFromResponse =
          response.status === 206
            ? Number(rangeTotal) || startOffset + contentLength
            : contentLength
        if (totalFromResponse > 0) part.sizeBytes = totalFromResponse
        const freeDiskGb = await freeDiskGbAt(path.dirname(part.destination))
        const remaining = Math.max(0, part.sizeBytes - startOffset) + 128 * MiB
        if (freeDiskGb > 0 && remaining > freeDiskGb * GiB) {
          await response.body?.cancel().catch(() => undefined)
          throw new Error(`Not enough disk space. ${formatBytesShort(remaining)} is still needed.`)
        }
        if (response.status !== 206) startOffset = 0
        part.status = 'downloading'
        part.receivedBytes = startOffset
        this.recomputeTotals(item)
        item.speedBps = 0
        item.etaSeconds = null
        this.updateDownload(item)
        await fsp.mkdir(path.dirname(partPath), { recursive: true })
        fd = await fsp.open(partPath, startOffset > 0 ? 'a' : 'w')
        if (!response.body) throw new Error('The server returned an empty response.')
        const reader = response.body.getReader()
        let lastTick = Date.now()
        let lastBytes = item.receivedBytes
        let lastUpdate = 0
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          await fd.write(Buffer.from(value))
          part.receivedBytes += value.byteLength
          this.recomputeTotals(item)
          const now = Date.now()
          if (now - lastUpdate > 350) {
            const elapsed = (now - lastTick) / 1000
            if (elapsed > 0.2) {
              const speed = Math.max(0, (item.receivedBytes - lastBytes) / elapsed)
              item.speedBps = Math.round(speed)
              item.etaSeconds =
                item.totalBytes > item.receivedBytes && speed > 0
                  ? Math.ceil((item.totalBytes - item.receivedBytes) / speed)
                  : null
              lastTick = now
              lastBytes = item.receivedBytes
            }
            lastUpdate = now
            this.updateDownload(item, false)
          }
        }
        await fd.close()
        fd = null
        const finalPartSize = (await fsp.stat(partPath)).size
        if (part.sizeBytes > 0 && finalPartSize !== part.sizeBytes) {
          throw new Error(
            `Download incomplete: received ${formatBytesShort(finalPartSize)} of ${formatBytesShort(part.sizeBytes)}. Resume to continue.`,
          )
        }
        if (part.sha256) {
          const actual = await hashFile(partPath)
          if (actual !== part.sha256) {
            await unlinkQuietly(partPath)
            throw new Error('SHA-256 check failed. The incomplete file was removed. Start the download again.')
          }
        }
        await fsp.rename(partPath, part.destination)
        part.status = 'completed'
        part.sizeBytes = finalPartSize
        part.receivedBytes = finalPartSize
        this.recomputeTotals(item)
        item.updatedAt = new Date().toISOString()
        this.saveState()
        this.emit('local.download', this.cloneDownload(item))
      }

      item.status = 'completed'
      item.speedBps = 0
      item.etaSeconds = null
      item.error = null
      this.recomputeTotals(item)
      const primary = item.files[0]!.destination
      try {
        const primaryStat = await fsp.stat(primary)
        const inspected = await this.inspectHeader(primary, primaryStat.size, primaryStat.mtimeMs)
        if (inspected.metadata) {
          item.gguf = classifyGguf(inspected.metadata, path.basename(primary), { splitComplete: item.files.length > 1 })
        }
      } catch {
        // The completed download is still shown; the library scan validates it.
      }
      this.updateDownload(item)
      this.emit('local.library', {})
    } catch (error) {
      if (fd) await fd.close().catch(() => undefined)
      if (active.intent === 'pause') {
        item.status = 'paused'
        for (const part of item.files) {
          if (part.status === 'downloading') part.status = 'pending'
        }
        item.speedBps = 0
        item.etaSeconds = null
      } else if (active.intent === 'cancel') {
        await this.deleteItemFiles(item)
        for (const part of item.files) {
          part.status = 'pending'
          part.receivedBytes = 0
        }
        item.status = 'cancelled'
        item.speedBps = 0
        item.etaSeconds = null
        item.error = null
        this.recomputeTotals(item)
      } else {
        item.status = 'failed'
        item.error = error instanceof Error ? error.message || 'Download failed.' : 'Download failed.'
        for (const part of item.files) {
          if (part.status === 'downloading') part.status = 'pending'
        }
        item.speedBps = 0
        item.etaSeconds = null
      }
      this.updateDownload(item)
    }
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return
    this.shuttingDown = true
    // Stop the local engine first so no model server outlives Codeon if quit is cut short.
    await this.stopEngine()
    for (const active of this.active.values()) {
      active.intent = 'pause'
      active.controller.abort()
    }
    await Promise.race([
      Promise.allSettled(Array.from(this.active.values()).map((active) => active.done)),
      delay(2000),
    ])
    this.saveState()
  }
}
