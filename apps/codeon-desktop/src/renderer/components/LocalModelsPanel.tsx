import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  CircleAlert,
  Clock,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react'

import type {
  Bootstrap,
  HfModelFile,
  HfModelSummary,
  HfRepoDetail,
  LocalDownloadItem,
  LocalDownloadStatus,
  LocalEngineInfo,
  LocalFit,
  LocalModelInfo,
  LocalStatus,
  ModelRef,
} from '../types'
import { LOCAL_MODELS_PROVIDER_ID, formatRelativeTime, pathKey, sanitizeError } from '../utils'
import { usePresence, useRetained } from './Presence'

type LocalModelsPanelProps = {
  selectedModel: ModelRef | null
  activeSessionId?: string | null
  onConnected: (snapshot: Bootstrap) => void
}

type LocalTab = 'discover' | 'models' | 'downloads'

const SEARCH_SUGGESTIONS = ['Qwen3 GGUF', 'Llama 3.1 GGUF', 'Gemma 3 GGUF', 'Mistral GGUF', 'DeepSeek GGUF']

function formatBytes(bytes: number): string {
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

function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  return `${formatBytes(bytesPerSecond)}/s`
}

function formatEta(seconds: number | null): string {
  if (!seconds || seconds <= 0) return ''
  if (seconds < 60) return `${Math.ceil(seconds)}s left`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${Math.round(seconds % 60)}s left`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m left`
}

function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`
  return String(value)
}

function fitLabel(fit: LocalFit | null | undefined): string {
  switch (fit) {
    case 'good':
      return 'Fits this PC'
    case 'tight':
      return 'Close to the limit'
    case 'too-large':
      return 'Likely too large'
    case 'no-disk':
      return 'Not enough disk'
    default:
      return 'Fit unknown'
  }
}

function fitClass(fit: LocalFit | null | undefined): string {
  return `lm-pill lm-fit-${fit ?? 'unknown'}`
}

/** Flag quantizations that are too compressed for reliable answers. */
function qualityWarning(quant: string | null | undefined): string | null {
  const value = String(quant ?? '').toUpperCase().replace(/^UD-/, '')
  if (!/^(?:IQ[12]|Q[12])(?:_|$)/.test(value)) return null
  return 'Very compressed quant (Q2 or lower). Answers may be poor or nonsensical. Pick Q4 or higher when it fits.'
}


function parameterCountB(fileName: string): number | null {
  const base = fileName.split('/').pop() ?? fileName
  const match = /(\d+(?:\.\d+)?)\s*b(?![a-z0-9])/i.exec(` ${base}`)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 && value < 2000 ? value : null
}

function isQ4OrBetter(quant: string | null | undefined): boolean {
  const value = String(quant ?? '').toUpperCase().replace(/^UD-/, '')
  if (!value) return false
  return /^(?:Q(?:4|5|6|8)|IQ4|BF16|F16|F32)/.test(value)
}

function recommendedForTools(input: { fileName?: string | null; quant?: string | null; fit?: LocalFit | null }): boolean {
  const params = input.fileName ? parameterCountB(input.fileName) : null
  if (!params || params < 4) return false
  if (!isQ4OrBetter(input.quant)) return false
  return input.fit === 'good' || input.fit === 'tight'
}

function downloadStatusLabel(status: LocalDownloadStatus): string {
  switch (status) {
    case 'queued':
      return 'Queued'
    case 'downloading':
      return 'Downloading'
    case 'paused':
      return 'Paused'
    case 'completed':
      return 'Completed'
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Cancelled'
    default:
      return status
  }
}

function downloadStatusClass(status: LocalDownloadStatus): string {
  switch (status) {
    case 'downloading':
      return 'lm-pill-accent'
    case 'paused':
    case 'queued':
      return 'lm-pill-amber'
    case 'completed':
      return 'lm-pill-green'
    case 'failed':
      return 'lm-pill-red'
    default:
      return 'lm-pill-muted'
  }
}

function isActiveDownload(status: LocalDownloadStatus): boolean {
  return status === 'downloading' || status === 'queued' || status === 'paused'
}

/** Accept a Hugging Face repository link, `org/repo` pair, or file link. */
function parseRepoInput(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(text)) return text
  if (!/^(https?:\/\/)?(www\.|huggingface\.co|hf\.co)/i.test(text)) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (url.hostname !== 'huggingface.co' && url.hostname !== 'www.huggingface.co' && url.hostname !== 'hf.co') {
      return null
    }
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const repoId = `${parts[0]}/${parts[1]}`
    return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repoId) ? repoId : null
  } catch {
    return null
  }
}

function splitRepoName(id: string): { author: string; name: string } {
  const index = id.indexOf('/')
  if (index === -1) return { author: 'huggingface', name: id }
  return { author: id.slice(0, index), name: id.slice(index + 1) }
}

export function LocalModelsPanel({ selectedModel, activeSessionId, onConnected }: LocalModelsPanelProps) {
  const [status, setStatus] = useState<LocalStatus | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [tab, setTab] = useState<LocalTab>('discover')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<HfModelSummary[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searched, setSearched] = useState(false)
  const [repo, setRepo] = useState<HfRepoDetail | null>(null)
  const [repoLoading, setRepoLoading] = useState(false)
  const [repoError, setRepoError] = useState<string | null>(null)
  const [openRepoId, setOpenRepoId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [startingFile, setStartingFile] = useState<string | null>(null)
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<LocalModelInfo | null>(null)
  const [confirmRemoveDownload, setConfirmRemoveDownload] = useState<LocalDownloadItem | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const deleteConfirmPresence = usePresence(Boolean(confirmDeleteModel), 180)
  const shownDeleteModel = useRetained(confirmDeleteModel)
  const removeConfirmPresence = usePresence(Boolean(confirmRemoveDownload), 180)
  const shownRemoveDownload = useRetained(confirmRemoveDownload)

  const mountedRef = useRef(true)
  const statusRequestRef = useRef(0)
  const searchRequestRef = useRef(0)
  const repoRequestRef = useRef(0)
  const searchTimerRef = useRef<number | null>(null)
  const refreshTimerRef = useRef<number | null>(null)
  const noteTimerRef = useRef<number | null>(null)

  const showNote = useCallback((text: string) => {
    setNote(text)
    if (noteTimerRef.current) window.clearTimeout(noteTimerRef.current)
    noteTimerRef.current = window.setTimeout(() => {
      noteTimerRef.current = null
      if (mountedRef.current) setNote(null)
    }, 4500)
  }, [])

  const refreshStatus = useCallback(async (refresh = false) => {
    const requestId = ++statusRequestRef.current
    if (refresh) setLoadingStatus(true)
    try {
      const response = await window.codeon.request('local.status', { refresh })
      if (!mountedRef.current || requestId !== statusRequestRef.current) return
      setStatus(response?.status as LocalStatus)
      setStatusError(null)
    } catch (err) {
      if (!mountedRef.current || requestId !== statusRequestRef.current) return
      setStatusError(sanitizeError(err))
    } finally {
      if (mountedRef.current && requestId === statusRequestRef.current) setLoadingStatus(false)
    }
  }, [])

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null
      void refreshStatus(false)
    }, 400)
  }, [refreshStatus])

  const mergeDownload = useCallback((item: LocalDownloadItem) => {
    if (!item || typeof item.id !== 'string') return
    setStatus((previous) => {
      if (!previous) return previous
      const exists = previous.downloads.some((entry) => entry.id === item.id)
      return {
        ...previous,
        downloads: exists
          ? previous.downloads.map((entry) => (entry.id === item.id ? item : entry))
          : [item, ...previous.downloads],
      }
    })
  }, [])

  const runSearch = useCallback(async (raw: string) => {
    const text = raw.trim()
    if (parseRepoInput(text)) return
    const requestId = ++searchRequestRef.current
    setSearching(true)
    setSearchError(null)
    try {
      const response = await window.codeon.request('local.search', { query: text, limit: 30 })
      if (!mountedRef.current || requestId !== searchRequestRef.current) return
      setResults(Array.isArray(response?.models) ? (response.models as HfModelSummary[]) : [])
      setSearched(true)
    } catch (err) {
      if (!mountedRef.current || requestId !== searchRequestRef.current) return
      setSearchError(sanitizeError(err))
      setSearched(true)
    } finally {
      if (mountedRef.current && requestId === searchRequestRef.current) setSearching(false)
    }
  }, [])

  const openRepo = useCallback(async (raw: string) => {
    const repoId = parseRepoInput(raw)
    if (!repoId) {
      setRepoError('Enter a Hugging Face link or an org/repo name, for example Qwen/Qwen3-8B-GGUF.')
      return
    }
    const requestId = ++repoRequestRef.current
    setOpenRepoId(repoId)
    setRepoLoading(true)
    setRepoError(null)
    setRepo(null)
    setTab('discover')
    try {
      const response = await window.codeon.request('local.repo', { repoId })
      if (!mountedRef.current || requestId !== repoRequestRef.current) return
      const detail = response?.repo as HfRepoDetail
      setRepo(detail)
      setOpenRepoId(detail.id)
    } catch (err) {
      if (!mountedRef.current || requestId !== repoRequestRef.current) return
      setRepoError(sanitizeError(err))
    } finally {
      if (mountedRef.current && requestId === repoRequestRef.current) setRepoLoading(false)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void refreshStatus(false)
    const unsubscribe = window.codeon.onEvent((envelope) => {
      const { event, data } = envelope
      if (event === 'local.download') {
        const item = data as LocalDownloadItem
        if (!item || typeof item.id !== 'string') return
        mergeDownload(item)
        if (item.status === 'completed') scheduleRefresh()
        return
      }
      if (event === 'local.engine') {
        const engine = data as LocalEngineInfo
        if (!engine || typeof engine !== 'object') return
        setStatus((previous) => (previous ? { ...previous, engine } : previous))
        return
      }
      if (event === 'local.library') {
        scheduleRefresh()
      }
    })
    return () => {
      mountedRef.current = false
      unsubscribe()
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current)
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current)
      if (noteTimerRef.current) window.clearTimeout(noteTimerRef.current)
    }
  }, [mergeDownload, refreshStatus, scheduleRefresh])

  useEffect(() => {
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current)
    if (parseRepoInput(query)) return
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null
      void runSearch(query)
    }, 350)
    return () => {
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current)
    }
  }, [query, runSearch])

  const loadModel = useCallback(
    async (model: LocalModelInfo) => {
      setBusy(`load:${model.id}`)
      setError(null)
      setStatus((previous) =>
        previous
          ? {
              ...previous,
              engine: { ...previous.engine, loadingModelId: model.id, error: null },
            }
          : previous,
      )
      try {
        const response = await window.codeon.request('local.loadModel', {
          id: model.id,
          ...(activeSessionId ? { sessionID: activeSessionId } : {}),
        })
        if (!mountedRef.current) return
        if (response?.settings) onConnected(response as Bootstrap)
        showNote(`"${model.displayName}" is now active.`)
        void refreshStatus(false)
      } catch (err) {
        if (!mountedRef.current) return
        setError(sanitizeError(err))
        void refreshStatus(false)
      } finally {
        if (mountedRef.current) setBusy(null)
      }
    },
    [activeSessionId, onConnected, refreshStatus, showNote],
  )

  const stopEngine = useCallback(async () => {
    setBusy('stop')
    setError(null)
    try {
      const response = await window.codeon.request('local.stopEngine')
      if (!mountedRef.current) return
      if (response?.settings) onConnected(response as Bootstrap)
      showNote('Local engine stopped.')
      void refreshStatus(false)
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [onConnected, refreshStatus, showNote])

  const stopLoading = useCallback(async () => {
    setBusy('stop')
    setError(null)
    try {
      await window.codeon.request('local.stopLoad')
      if (!mountedRef.current) return
      setStatus((previous) =>
        previous ? { ...previous, engine: { ...previous.engine, loadingModelId: null } } : previous,
      )
      showNote('Local model loading stopped.')
      void refreshStatus(false)
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [refreshStatus, showNote])

  const openPath = useCallback(async (target: string | undefined) => {
    if (!target) return
    const problem = await window.codeon.openPath(target)
    if (problem && mountedRef.current) setError(problem)
  }, [])

  const changeFolder = useCallback(async () => {
    setBusy('folder')
    setError(null)
    try {
      const picked = await window.codeon.pickModelFolder()
      if (!picked) return
      const response = await window.codeon.request('local.setModelDir', { path: picked })
      if (!mountedRef.current) return
      if (response?.settings) onConnected(response as Bootstrap)
      showNote(`Local models folder changed to ${picked}`)
      await refreshStatus(true)
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [onConnected, refreshStatus, showNote])

  const startDownload = useCallback(
    async (repoDetail: HfRepoDetail, file: HfModelFile) => {
      const key = `${repoDetail.id}:${file.path}`
      setStartingFile(key)
      setError(null)
      try {
        const response = await window.codeon.request('local.startDownload', {
          repoId: repoDetail.id,
          label: repoDetail.id,
          files: file.parts.map((part) => ({
            path: part.path,
            fileName: part.fileName,
            sizeBytes: part.sizeBytes,
            sha256: part.sha256,
          })),
          requiredGb: file.requiredGb,
          fit: file.fit,
        })
        if (!mountedRef.current) return
        if (response?.download) mergeDownload(response.download as LocalDownloadItem)
        showNote(`Download started: ${file.fileName}`)
        void refreshStatus(false)
      } catch (err) {
        if (mountedRef.current) setError(sanitizeError(err))
      } finally {
        if (mountedRef.current) setStartingFile(null)
      }
    },
    [mergeDownload, refreshStatus, showNote],
  )

  const pauseDownload = useCallback(async (id: string) => {
    setBusy(`dl:pause:${id}`)
    setError(null)
    try {
      const response = await window.codeon.request('local.pauseDownload', { id })
      if (!mountedRef.current) return
      if (response?.download) setStatus((previous) => {
        if (!previous) return previous
        return {
          ...previous,
          downloads: previous.downloads.map((entry) => (entry.id === id ? (response.download as LocalDownloadItem) : entry)),
        }
      })
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [])

  const resumeDownload = useCallback(async (id: string) => {
    setBusy(`dl:resume:${id}`)
    setError(null)
    try {
      const response = await window.codeon.request('local.resumeDownload', { id })
      if (!mountedRef.current) return
      if (response?.download) mergeDownload(response.download as LocalDownloadItem)
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [mergeDownload])

  const cancelDownload = useCallback(async (id: string) => {
    setBusy(`dl:cancel:${id}`)
    setError(null)
    try {
      const response = await window.codeon.request('local.cancelDownload', { id })
      if (!mountedRef.current) return
      if (response?.download) mergeDownload(response.download as LocalDownloadItem)
      showNote('Download cancelled. Partial files were removed.')
    } catch (err) {
      if (mountedRef.current) setError(sanitizeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }, [mergeDownload, showNote])

  const removeDownloadNow = useCallback(
    async (item: LocalDownloadItem) => {
      setConfirmBusy(true)
      setError(null)
      try {
        const response = await window.codeon.request('local.removeDownload', { id: item.id })
        if (!mountedRef.current) return
        setStatus((previous) =>
          previous ? { ...previous, downloads: previous.downloads.filter((entry) => entry.id !== item.id) } : previous,
        )
        if (response?.settings) onConnected(response as Bootstrap)
        setConfirmRemoveDownload(null)
        showNote(item.status === 'completed' ? 'Model file deleted from disk.' : 'Download removed.')
        void refreshStatus(false)
      } catch (err) {
        if (mountedRef.current) {
          setError(sanitizeError(err))
          setConfirmRemoveDownload(null)
        }
      } finally {
        if (mountedRef.current) setConfirmBusy(false)
      }
    },
    [onConnected, refreshStatus, showNote],
  )

  const deleteModelNow = useCallback(async () => {
    if (!confirmDeleteModel) return
    const target = confirmDeleteModel
    setConfirmBusy(true)
    setError(null)
    setBusy(`delete:${target.id}`)
    try {
      const response = await window.codeon.request('local.removeModel', { id: target.id })
      if (!mountedRef.current) return
      if (response?.settings) onConnected(response as Bootstrap)
      setConfirmDeleteModel(null)
      showNote(`"${target.displayName}" was deleted from disk.`)
      void refreshStatus(false)
    } catch (err) {
      if (mountedRef.current) {
        setError(sanitizeError(err))
        setConfirmDeleteModel(null)
      }
    } finally {
      if (mountedRef.current) {
        setConfirmBusy(false)
        setBusy(null)
      }
    }
  }, [confirmDeleteModel, onConnected, refreshStatus, showNote])

  const refreshAll = useCallback(async () => {
    setError(null)
    await refreshStatus(true)
    if (repo) {
      void openRepo(repo.id)
    } else if (tab === 'discover') {
      void runSearch(query)
    }
  }, [openRepo, query, refreshStatus, repo, runSearch, tab])

  const modelByPath = useMemo(() => {
    const map = new Map<string, LocalModelInfo>()
    for (const model of status?.models ?? []) {
      map.set(pathKey(model.path), model)
      if (model.fileName) map.set(pathKey(model.fileName), model)
    }
    return map
  }, [status?.models])

  const downloadByFileKey = useMemo(() => {
    const map = new Map<string, LocalDownloadItem>()
    for (const item of status?.downloads ?? []) {
      map.set(`${item.repoId}::${item.filePath}`, item)
    }
    return map
  }, [status?.downloads])

  const models = status?.models ?? []
  const downloads = status?.downloads ?? []
  const activeDownloads = downloads.filter((item) => isActiveDownload(item.status)).length
  const repoIdFromQuery = parseRepoInput(query)
  const engine = status?.engine
  const hardware = status?.hardware
  const engineLoadingId = engine?.loadingModelId ?? null
  const engineAvailable = Boolean(engine?.found)
  const heroTitle = 'Local Models'
  const heroText =
    'Search Hugging Face, download GGUF models, and run them on this PC. Each model shows how much memory it needs.'

  if (!status) {
    return (
      <div className="lm-root">
        <div className="settings-pane-head lm-head">
          <div>
            <h2>{heroTitle}</h2>
            <p>{heroText}</p>
          </div>
        </div>
        {statusError ? (
          <div className="lm-error" role="alert">
            <CircleAlert size={15} />
            <span>{statusError}</span>
            <button className="lm-link-btn" type="button" onClick={() => void refreshStatus(true)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="lm-loading">
            <Loader2 size={18} className="spin" />
            <span>Checking your system and model folder…</span>
          </div>
        )}
      </div>
    )
  }

  const renderFileRow = (repoDetail: HfRepoDetail, file: HfModelFile) => {
    const key = `${repoDetail.id}::${file.path}`
    const existing = downloadByFileKey.get(key)
    const libraryModel = existing?.status === 'completed' ? modelByPath.get(pathKey(existing.destination)) : undefined
    const inUse =
      Boolean(libraryModel) &&
      selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID &&
      selectedModel.id === libraryModel!.id
    const starting = startingFile === `${repoDetail.id}:${file.path}`
    const noDisk = file.fit === 'no-disk'
    const quality = file.runnable ? qualityWarning(file.quant) : null
    return (
      <div className={`lm-file ${file.recommended ? 'recommended' : ''}`} key={file.path}>
        <div className="lm-file-main">
          <div className="lm-file-name" title={file.path}>
            {file.fileName}
          </div>
          <div className="lm-file-details">
            {file.quant ? <span className="lm-pill lm-pill-quant">{file.quant}</span> : null}
            <span className="lm-file-size">{formatBytes(file.sizeBytes)}</span>
            {file.requiredGb != null ? <span className="lm-file-need">Needs ~{file.requiredGb} GB</span> : null}
            {file.parts.length > 1 ? <span className="lm-pill lm-pill-muted">{file.parts.length} parts</span> : null}
          </div>
          <div className="lm-file-tags">
            {file.recommended ? (
              <span className="lm-pill lm-pill-accent">
                <Check size={11} /> Recommended
              </span>
            ) : null}
            {recommendedForTools({ fileName: file.fileName, quant: file.quant, fit: file.fit }) ? (
              <span className="lm-pill lm-pill-accent">
                <Check size={11} /> Recommended for tools
              </span>
            ) : null}
            {file.fit ? (
              <span className={fitClass(file.fit)} title={file.fitReason ?? undefined}>
                {fitLabel(file.fit)}
              </span>
            ) : null}
          </div>
          {file.fit && file.fit !== 'good' && file.fitReason ? (
            <div className="lm-file-note">{file.fitReason}</div>
          ) : null}
          {quality ? <div className="lm-file-note">{quality}</div> : null}
          {file.parts.length > 1 && file.note ? <div className="lm-file-note">{file.note}</div> : null}
        </div>
        <div className="lm-file-action">
          {libraryModel ? (
            <>
              <span className="lm-pill lm-pill-green">
                <Check size={11} /> Downloaded
              </span>
              {inUse ? (
                <span className="lm-pill lm-pill-accent">In use</span>
              ) : (
                <button
                  className="btn btn-primary btn-small"
                  type="button"
                  onClick={() => void loadModel(libraryModel)}
                  disabled={busy === `load:${libraryModel.id}` || !engineAvailable}
                >
                  {busy === `load:${libraryModel.id}` ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
                  Use
                </button>
              )}
            </>
          ) : existing && isActiveDownload(existing.status) ? (
            <button className="btn btn-secondary btn-small" type="button" onClick={() => setTab('downloads')}>
              {downloadStatusLabel(existing.status)}
              <ChevronRight size={12} />
            </button>
          ) : existing && existing.status === 'failed' ? (
            <>
              <span className="lm-pill lm-pill-red">Failed</span>
              <button
                className="btn btn-primary btn-small"
                type="button"
                onClick={() => void resumeDownload(existing.id)}
                disabled={busy === `dl:resume:${existing.id}`}
              >
                Retry
              </button>
            </>
          ) : existing && existing.status === 'completed' ? (
            <>
              <span className="lm-pill lm-pill-green">
                <Check size={11} /> Downloaded
              </span>
              <button className="btn btn-secondary btn-small" type="button" onClick={() => void refreshStatus(true)}>
                Rescan
              </button>
            </>
          ) : (
            <>
              {file.fit === 'too-large' ? <span className="lm-file-warn">May not run well on this PC</span> : null}
              <button
                className="btn btn-primary btn-small"
                type="button"
                onClick={() => void startDownload(repoDetail, file)}
                disabled={starting || noDisk || file.sizeBytes <= 0}
                title={noDisk ? (file.fitReason ?? 'Not enough free disk space.') : undefined}
              >
                {starting ? <Loader2 size={12} className="spin" /> : <Download size={12} />}
                {starting ? 'Starting…' : `Download ${formatBytes(file.sizeBytes)}`}
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  const renderRepoDetail = () => {
    if (repoLoading) {
      return (
        <div className="lm-detail-empty">
          <Loader2 size={20} className="spin" />
          <div>Loading repository…</div>
        </div>
      )
    }
    if (repoError) {
      return (
        <div className="lm-detail-empty">
          <CircleAlert size={20} />
          <div className="lm-detail-empty-title">Could not open this repository</div>
          <p>{repoError}</p>
          {openRepoId ? (
            <button className="btn btn-secondary btn-small" type="button" onClick={() => void openRepo(openRepoId)}>
              <RefreshCw size={12} /> Try again
            </button>
          ) : null}
        </div>
      )
    }
    if (!repo) {
      return (
        <div className="lm-detail-empty">
          <HardDrive size={24} />
          <div className="lm-detail-empty-title">Pick a model to see its details</div>
          <p>
            Choose a model on the left, or paste a Hugging Face link. You will see every GGUF file, its download
            size, the memory it needs to run, and whether it fits this PC.
          </p>
        </div>
      )
    }
    const displayTags = repo.tags
      .filter(
        (tag) =>
          !tag.startsWith('license:') &&
          tag !== 'gguf' &&
          tag !== 'conversational' &&
          tag !== 'text-generation' &&
          tag !== 'transformers',
      )
      .slice(0, 6)
    return (
      <>
        <div className="lm-repo-head">
          <div className="lm-repo-head-main">
            <h3 className="lm-repo-title" title={repo.id}>
              {repo.id}
            </h3>
            <div className="lm-repo-meta">
              <span>
                <Download size={12} /> {formatCount(repo.downloads)} downloads
              </span>
              <span>
                <Star size={12} /> {formatCount(repo.likes)}
              </span>
              {repo.lastModified ? (
                <span>
                  <Clock size={12} /> Updated {formatRelativeTime(Date.parse(repo.lastModified)) || 'recently'}
                </span>
              ) : null}
              {repo.license ? <span>{repo.license}</span> : null}
            </div>
            {(repo.gated || displayTags.length > 0) && (
              <div className="lm-repo-tags">
                {repo.gated ? <span className="lm-pill lm-pill-amber">Gated</span> : null}
                {displayTags.map((tag) => (
                  <span className="lm-pill lm-pill-muted" key={tag}>
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => void window.codeon.openExternal(`https://huggingface.co/${repo.id}`)}
          >
            <ExternalLink size={12} /> Hugging Face
          </button>
        </div>

        {repo.files.length === 0 ? (
          <div className="lm-empty-inline">
            No runnable GGUF files were found in this repository. Split models are listed only when every part
            exists, and adapter, projector, and draft files are hidden.
          </div>
        ) : (
          <div>
            <div className="lm-section-label lm-section-label-row">
              <span>Download options</span>
              <span className="lm-section-note">
                Memory needs include a 16K context and the local engine overhead.
              </span>
            </div>
            <div className="lm-file-list">{repo.files.map((file) => renderFileRow(repo, file))}</div>
          </div>
        )}

        {repo.readme ? (
          <div>
            <div className="lm-section-label">README</div>
            <div className="lm-readme">{repo.readme}</div>
          </div>
        ) : null}
      </>
    )
  }

  const renderModels = () => {
    if (models.length === 0) {
      return (
        <div className="lm-empty">
          <HardDrive size={24} />
          <div className="lm-empty-title">No local models yet</div>
          <p>
            Search Hugging Face for a GGUF model that fits this PC, or copy GGUF files into the model folder and
            refresh.
          </p>
          <div className="lm-empty-actions">
            <button className="btn btn-primary btn-small" type="button" onClick={() => setTab('discover')}>
              <Search size={13} /> Browse models
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => void openPath(status.modelDir)}
            >
              <FolderOpen size={13} /> Open folder
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => void refreshStatus(true)}
              disabled={loadingStatus}
            >
              <RefreshCw size={13} className={loadingStatus ? 'spin' : ''} /> Rescan folder
            </button>
          </div>
        </div>
      )
    }
    return (
      <div className="lm-model-list">
        {models.map((model) => {
          const running = engine?.runningModelId === model.id
          const selected = selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID && selectedModel.id === model.id
          const inUse = selected && running
          const loading = engine?.loadingModelId === model.id || busy === `load:${model.id}`
          const anyBusy = Boolean(busy)
          const quality = qualityWarning(model.quantization)
          return (
            <div className={`lm-model-card ${inUse ? 'in-use' : ''}`} key={model.id}>
              <div className="lm-model-main">
                <div className="lm-model-title-row">
                  <span className="lm-model-name" title={model.displayName}>
                    {model.displayName}
                  </span>
                  {inUse ? <span className="lm-pill lm-pill-accent">In use</span> : null}
                  {running ? (
                    <span className="lm-pill lm-pill-green">
                      <span className="lm-dot online" /> Running
                    </span>
                  ) : null}
                  {loading ? (
                    <span className="lm-pill lm-pill-amber">
                      <Loader2 size={11} className="spin" /> Loading…
                    </span>
                  ) : null}
                  <span className={fitClass(model.fit)} title={model.fitReason}>
                    {fitLabel(model.fit)}
                  </span>
                  {model.quantization ? <span className="lm-pill lm-pill-quant">{model.quantization}</span> : null}
                  {recommendedForTools({ fileName: model.fileName, quant: model.quantization, fit: model.fit }) ? (
                    <span className="lm-pill lm-pill-accent">
                      <Check size={11} /> Recommended for tools
                    </span>
                  ) : null}
                </div>
                <div className="lm-model-file" title={model.path}>
                  {model.fileName}
                  {model.parts > 1 ? ` · ${model.parts} parts` : ''}
                </div>
                <div className="lm-model-meta">
                  <span>{formatBytes(model.sizeBytes)} on disk</span>
                  <span>Needs ~{model.requiredGb} GB to run</span>
                  <span>{Math.round(model.contextTokens / 1024)}K context</span>
                  {model.architecture ? <span>{model.architecture}</span> : null}
                  {model.source ? <span>from {model.source}</span> : null}
                </div>
                {model.fit !== 'good' ? <div className="lm-model-fit-reason">{model.fitReason}</div> : null}
                {quality ? <div className="lm-model-fit-reason">{quality}</div> : null}
              </div>
              <div className="lm-model-actions">
                {inUse ? null : (
                  <button
                    className="btn btn-primary btn-small"
                    type="button"
                    onClick={() => void loadModel(model)}
                    disabled={anyBusy || !engineAvailable}
                    title={
                      !engineAvailable
                        ? 'Install Locally Uncensored or llama.cpp to run models.'
                        : model.fit !== 'good'
                          ? model.fitReason
                          : 'Load and use this model in chats'
                    }
                  >
                    {busy === `load:${model.id}` || loading ? <Loader2 size={12} className="spin" /> : <Zap size={12} />}
                    Use
                  </button>
                )}
                {running ? (
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    onClick={() => void stopEngine()}
                    disabled={busy === 'stop'}
                  >
                    {busy === 'stop' ? <Loader2 size={12} className="spin" /> : <Square size={12} />}
                    Stop
                  </button>
                ) : loading ? (
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    onClick={() => void stopLoading()}
                    disabled={busy === 'stop'}
                  >
                    <Square size={12} /> Stop loading
                  </button>
                ) : null}
                <button
                  className="btn btn-ghost btn-small danger"
                  type="button"
                  onClick={() => setConfirmDeleteModel(model)}
                  disabled={anyBusy || loading}
                  title="Delete the model file from disk"
                >
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  const renderDownloads = () => {
    if (downloads.length === 0) {
      return (
        <div className="lm-empty">
          <Download size={24} />
          <div className="lm-empty-title">No downloads yet</div>
          <p>Models you download from Hugging Face show their progress here. You can pause, resume, or cancel them.</p>
          <div className="lm-empty-actions">
            <button className="btn btn-primary btn-small" type="button" onClick={() => setTab('discover')}>
              <Search size={13} /> Find a model
            </button>
          </div>
        </div>
      )
    }
    return (
      <div className="lm-download-list">
        {downloads.map((item) => {
          const percent =
            item.totalBytes > 0 ? Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100)) : 0
          const libraryModel = item.status === 'completed' ? modelByPath.get(pathKey(item.destination)) : undefined
          const inUse =
            Boolean(libraryModel) &&
            selectedModel?.providerID === LOCAL_MODELS_PROVIDER_ID &&
            selectedModel.id === libraryModel!.id
          const itemBusy = Boolean(busy && busy.endsWith(`:${item.id}`))
          const barClass =
            item.status === 'paused' || item.status === 'queued'
              ? 'paused'
              : item.status === 'failed'
                ? 'failed'
                : item.status === 'completed'
                  ? 'completed'
                  : ''
          return (
            <div className="lm-download-card" key={item.id}>
              <div className="lm-download-head">
                <div className="lm-download-main">
                  <div className="lm-download-title-row">
                    <span className="lm-download-label" title={item.label}>
                      {item.label}
                    </span>
                    <span className={`lm-pill ${downloadStatusClass(item.status)}`}>
                      {downloadStatusLabel(item.status)}
                    </span>
                    {item.fit ? <span className={fitClass(item.fit)}>{fitLabel(item.fit)}</span> : null}
                    {inUse ? <span className="lm-pill lm-pill-accent">In use</span> : null}
                  </div>
                  <div className="lm-download-file" title={item.destination}>
                    {item.fileName}
                    {item.files.length > 1 ? ` · ${item.files.length} parts` : ''}
                    {item.requiredGb ? ` · Needs ~${item.requiredGb} GB to run` : ''}
                  </div>
                </div>
                <div className="lm-download-actions">
                  {item.status === 'downloading' || item.status === 'queued' ? (
                    <>
                      <button
                        className="btn btn-secondary btn-small"
                        type="button"
                        onClick={() => void pauseDownload(item.id)}
                        disabled={itemBusy}
                      >
                        <Pause size={12} /> Pause
                      </button>
                      <button
                        className="btn btn-ghost btn-small"
                        type="button"
                        onClick={() => void cancelDownload(item.id)}
                        disabled={itemBusy}
                      >
                        Cancel
                      </button>
                    </>
                  ) : null}
                  {item.status === 'paused' ? (
                    <>
                      <button
                        className="btn btn-primary btn-small"
                        type="button"
                        onClick={() => void resumeDownload(item.id)}
                        disabled={itemBusy}
                      >
                        {busy === `dl:resume:${item.id}` ? (
                          <Loader2 size={12} className="spin" />
                        ) : (
                          <Play size={12} />
                        )}
                        Resume
                      </button>
                      <button
                        className="btn btn-secondary btn-small"
                        type="button"
                        onClick={() => void cancelDownload(item.id)}
                        disabled={itemBusy}
                      >
                        Cancel
                      </button>
                    </>
                  ) : null}
                  {item.status === 'failed' || item.status === 'cancelled' ? (
                    <>
                      <button
                        className="btn btn-primary btn-small"
                        type="button"
                        onClick={() => void resumeDownload(item.id)}
                        disabled={itemBusy}
                      >
                        {busy === `dl:resume:${item.id}` ? (
                          <Loader2 size={12} className="spin" />
                        ) : (
                          <RefreshCw size={12} />
                        )}
                        {item.status === 'failed' ? 'Retry' : 'Download again'}
                      </button>
                      <button
                        className="btn btn-ghost btn-small danger"
                        type="button"
                        onClick={() => void removeDownloadNow(item)}
                        disabled={itemBusy}
                      >
                        Remove
                      </button>
                    </>
                  ) : null}
                  {item.status === 'completed' ? (
                    <>
                      {libraryModel ? (
                        inUse ? null : (
                          <button
                            className="btn btn-primary btn-small"
                            type="button"
                            onClick={() => void loadModel(libraryModel)}
                            disabled={busy === `load:${libraryModel.id}`}
                          >
                            {busy === `load:${libraryModel.id}` ? <Loader2 size={12} className="spin" /> : <Zap size={12} />} Use
                          </button>
                        )
                      ) : (
                        <button
                          className="btn btn-secondary btn-small"
                          type="button"
                          onClick={() => void refreshStatus(true)}
                        >
                          Rescan
                        </button>
                      )}
                      <button
                        className="btn btn-ghost btn-small danger"
                        type="button"
                        onClick={() => setConfirmRemoveDownload(item)}
                        disabled={itemBusy}
                      >
                        <Trash2 size={12} /> Delete file
                      </button>
                    </>
                  ) : null}
                  {item.status === 'downloading' || item.status === 'queued' || item.status === 'paused' ? (
                    <button
                      className="btn btn-ghost btn-small danger lm-icon-danger"
                      type="button"
                      onClick={() => setConfirmRemoveDownload(item)}
                      disabled={itemBusy}
                      title="Remove this download and its partial file"
                      aria-label="Remove download"
                    >
                      <Trash2 size={12} />
                    </button>
                  ) : null}
                </div>
              </div>
              {item.status !== 'completed' ? (
                <div className="lm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                  <div
                    className={`lm-progress-bar ${barClass}`}
                    style={{ width: `${item.status === 'cancelled' ? 0 : percent}%` }}
                  />
                </div>
              ) : null}
              <div className="lm-download-meta">
                <span>
                  {formatBytes(item.receivedBytes)} / {formatBytes(item.totalBytes)}
                  {item.totalBytes > 0 ? ` (${percent}%)` : ''}
                </span>
                {item.status === 'downloading' && item.speedBps > 0 ? <span>{formatSpeed(item.speedBps)}</span> : null}
                {item.status === 'downloading' && item.etaSeconds ? <span>{formatEta(item.etaSeconds)}</span> : null}
                {item.files.length > 1 ? (
                  <span>
                    {item.files.filter((part) => part.status === 'completed').length} / {item.files.length} parts done
                  </span>
                ) : null}
              </div>
              {item.error ? (
                <div className="lm-download-error">
                  <CircleAlert size={13} /> {item.error}
                </div>
              ) : null}
              {item.status === 'completed' && item.gguf && !item.gguf.runnable ? (
                <div className="lm-download-error">
                  <CircleAlert size={13} /> {item.gguf.message}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="lm-root">
      <div className="settings-pane-head settings-pane-head-row lm-head">
        <div>
          <h2>{heroTitle}</h2>
          <p>{heroText}</p>
        </div>
        <button
          className="btn btn-secondary btn-small"
          type="button"
          onClick={() => void refreshAll()}
          disabled={loadingStatus}
        >
          <RefreshCw size={13} className={loadingStatus ? 'spin' : ''} />
          {loadingStatus ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {statusError ? (
        <div className="lm-error" role="alert">
          <CircleAlert size={15} />
          <span>{statusError}</span>
          <button className="lm-link-btn" type="button" onClick={() => void refreshStatus(true)}>
            Try again
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="lm-error" role="alert">
          <CircleAlert size={15} />
          <span>{error}</span>
          <button
            className="icon-btn lm-error-close"
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss"
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {note ? (
        <div className="lm-note" role="status">
          <Check size={13} />
          <span>{note}</span>
        </div>
      ) : null}

      <section className="lm-hardware">
        <div className="lm-hw-grid">
          <div className="lm-hw-item">
            <MemoryStick size={15} />
            <div className="lm-hw-text">
              <span className="lm-hw-label">Memory</span>
              <span className="lm-hw-value">{hardware ? `${hardware.totalRamGb} GB RAM` : '—'}</span>
              <span className="lm-hw-sub">
                {hardware ? `~${hardware.usableMemoryGb} GB usable for models` : 'Checking…'}
              </span>
            </div>
          </div>
          <div className="lm-hw-item">
            <Monitor size={15} />
            <div className="lm-hw-text">
              <span className="lm-hw-label">Graphics</span>
              <span className="lm-hw-value" title={hardware?.gpuName ?? undefined}>
                {hardware ? (hardware.gpuName ?? 'No GPU detected') : '—'}
              </span>
              <span className="lm-hw-sub">
                {hardware
                  ? hardware.gpuUnified
                    ? 'Shared memory'
                    : hardware.gpuVramGb
                      ? `${hardware.gpuVramGb} GB VRAM`
                      : 'CPU inference'
                  : 'Checking…'}
              </span>
            </div>
          </div>
          <div className="lm-hw-item">
            <HardDrive size={15} />
            <div className="lm-hw-text">
              <span className="lm-hw-label">Disk</span>
              <span className="lm-hw-value">{hardware ? `${hardware.freeDiskGb} GB free` : '—'}</span>
              <span className="lm-hw-sub">On the model drive</span>
            </div>
          </div>
          <div className="lm-hw-item">
            <Cpu size={15} />
            <div className="lm-hw-text">
              <span className="lm-hw-label">Processor</span>
              <span className="lm-hw-value">{hardware ? `${hardware.cpuCores} threads` : '—'}</span>
              <span className="lm-hw-sub" title={hardware?.cpuModel ?? undefined}>
                {hardware?.cpuModel ?? 'Checking…'}
              </span>
            </div>
          </div>
        </div>

        <div className="lm-engine-row">
          <div className="lm-engine-status">
            <span className={`status-dot ${engineAvailable ? 'online' : ''}`} />
            <span className="lm-engine-text">
              {!engine
                ? 'Checking local engine…'
                : engineLoadingId
                  ? `Loading ${engineLoadingId}…`
                  : engine.runningModelId
                    ? `Engine running · ${engine.runningModelId}`
                    : engine.found
                      ? `${engine.name ?? 'Local engine'} ready`
                      : 'No local engine found'}
            </span>
            {engine?.path && !engine.runningModelId && !engineLoadingId ? (
              <span className="lm-engine-path" title={engine.path}>
                {engine.path}
              </span>
            ) : null}
          </div>
          <div className="lm-engine-actions">
            {engineLoadingId || engine?.runningModelId ? (
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => void (engineLoadingId ? stopLoading() : stopEngine())}
                disabled={busy === 'stop'}
              >
                {busy === 'stop' ? <Loader2 size={12} className="spin" /> : <Square size={12} />}
                {engineLoadingId ? 'Stop loading' : 'Stop engine'}
              </button>
            ) : null}
            <div className="lm-folder">
              <span className="lm-folder-path" title={status.modelDir}>
                {status.modelDir}
              </span>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => void openPath(status.modelDir)}
                title="Open the model folder"
              >
                <FolderOpen size={12} /> Open
              </button>
              <button
                className="btn btn-secondary btn-small"
                type="button"
                onClick={() => void changeFolder()}
                disabled={busy === 'folder'}
                title="Choose where downloaded models are stored"
              >
                {busy === 'folder' ? <Loader2 size={12} className="spin" /> : <HardDrive size={12} />}
                Change folder
              </button>
            </div>
          </div>
        </div>

        {engine && !engine.found ? (
          <div className="lm-engine-warn">
            <CircleAlert size={15} />
            <div>
              <strong>No local engine found.</strong> Codeon runs GGUF models with a llama.cpp-compatible server.
              Install Locally Uncensored or llama.cpp, then click Refresh. You can still search and download models
              without it.
              <div className="lm-engine-links">
                <button
                  className="lm-link-btn"
                  type="button"
                  onClick={() =>
                    void window.codeon.openExternal('https://github.com/PurpleDoubleD/locally-uncensored')
                  }
                >
                  <ExternalLink size={12} /> Locally Uncensored
                </button>
                <button
                  className="lm-link-btn"
                  type="button"
                  onClick={() => void window.codeon.openExternal('https://github.com/ggml-org/llama.cpp/releases')}
                >
                  <ExternalLink size={12} /> llama.cpp releases
                </button>
                <button className="lm-link-btn" type="button" onClick={() => void refreshStatus(true)}>
                  <RefreshCw size={12} /> Check again
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {engine?.error ? (
          <div className="lm-error lm-engine-error" role="alert">
            <CircleAlert size={15} />
            <span>{engine.error}</span>
          </div>
        ) : null}
      </section>

      <div className="lm-subtabs" role="tablist" aria-label="Local models sections">
        <button
          className={`lm-subtab ${tab === 'discover' ? 'active' : ''}`}
          type="button"
          role="tab"
          aria-selected={tab === 'discover'}
          onClick={() => setTab('discover')}
        >
          <Search size={13} /> Discover
        </button>
        <button
          className={`lm-subtab ${tab === 'models' ? 'active' : ''}`}
          type="button"
          role="tab"
          aria-selected={tab === 'models'}
          onClick={() => setTab('models')}
        >
          <HardDrive size={13} /> My Models
          {models.length > 0 ? <span className="lm-count">{models.length}</span> : null}
        </button>
        <button
          className={`lm-subtab ${tab === 'downloads' ? 'active' : ''}`}
          type="button"
          role="tab"
          aria-selected={tab === 'downloads'}
          onClick={() => setTab('downloads')}
        >
          <Download size={13} /> Downloads
          {activeDownloads > 0 ? <span className="lm-count active">{activeDownloads}</span> : null}
        </button>
      </div>

      {tab === 'discover' ? (
        <div className="lm-discover" role="tabpanel">
          <div className="lm-search-row">
            <div className="lm-search-box">
              <Search size={15} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  if (parseRepoInput(query)) void openRepo(query)
                  else void runSearch(query)
                }}
                placeholder="Search Hugging Face GGUF models, or paste a link or org/repo…"
                aria-label="Search Hugging Face models"
                spellCheck={false}
                autoComplete="off"
              />
              {query ? (
                <button
                  className="lm-search-clear"
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>
            {repoIdFromQuery ? (
              <button
                className="btn btn-primary btn-small"
                type="button"
                onClick={() => void openRepo(query)}
                disabled={repoLoading}
              >
                <ExternalLink size={13} /> Open repository
              </button>
            ) : null}
          </div>

          {!query.trim() ? (
            <div className="lm-chips">
              <span>Try:</span>
              {SEARCH_SUGGESTIONS.map((item) => (
                <button className="lm-chip" type="button" key={item} onClick={() => setQuery(item)}>
                  {item}
                </button>
              ))}
            </div>
          ) : null}

          {searchError ? (
            <div className="lm-error" role="alert">
              <CircleAlert size={14} />
              <span>{searchError}</span>
              <button className="lm-link-btn" type="button" onClick={() => void runSearch(query)}>
                Try again
              </button>
            </div>
          ) : null}

          <div className="lm-discover-grid">
            <div className="lm-results" role="listbox" aria-label="Hugging Face models">
              {searching && results.length === 0 ? (
                <div className="lm-list-state">
                  <Loader2 size={15} className="spin" /> Searching Hugging Face…
                </div>
              ) : null}
              {!searching && results.length === 0 && !searchError ? (
                <div className="lm-list-state">
                  {searched
                    ? 'No GGUF models matched that search. Try a model name, an author, or paste an org/repo link.'
                    : 'Loading popular GGUF models…'}
                </div>
              ) : null}
              {results.map((item) => {
                const { author, name } = splitRepoName(item.id)
                const active = repo?.id === item.id || openRepoId === item.id
                return (
                  <button
                    key={item.id}
                    className={`lm-result ${active ? 'active' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => void openRepo(item.id)}
                    title={item.id}
                  >
                    <span className="lm-result-avatar" aria-hidden="true">
                      {author.slice(0, 1).toUpperCase() || '?'}
                    </span>
                    <span className="lm-result-main">
                      <span className="lm-result-name">
                        {name}
                        <span className="lm-result-author"> / {author}</span>
                      </span>
                      <span className="lm-result-sub">
                        {item.gated ? 'Gated · ' : ''}
                        {item.downloads.toLocaleString()} downloads
                        {item.license ? ` · ${item.license}` : ''}
                      </span>
                    </span>
                    <span className="lm-result-meta">
                      <span className="lm-pill lm-pill-quant">GGUF</span>
                      {item.lastModified ? (
                        <span className="lm-result-age">
                          {formatRelativeTime(Date.parse(item.lastModified))}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )
              })}
              {searching && results.length > 0 ? (
                <div className="lm-list-foot">
                  <Loader2 size={12} className="spin" /> Updating results…
                </div>
              ) : null}
            </div>
            <div className="lm-detail">{renderRepoDetail()}</div>
          </div>
        </div>
      ) : null}

      {tab === 'models' ? (
        <div className="lm-tab-panel" role="tabpanel">
          {renderModels()}
        </div>
      ) : null}

      {tab === 'downloads' ? (
        <div className="lm-tab-panel" role="tabpanel">
          {renderDownloads()}
        </div>
      ) : null}

      {deleteConfirmPresence.mounted && shownDeleteModel ? (
        <div
          className={`lm-confirm-overlay ${deleteConfirmPresence.closing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !confirmBusy && !deleteConfirmPresence.closing) {
              setConfirmDeleteModel(null)
            }
          }}
        >
          <div className="lm-confirm" role="alertdialog" aria-modal="true" aria-labelledby="lm-delete-title">
            <div className="lm-confirm-head">
              <span className="lm-confirm-icon">
                <Trash2 size={16} />
              </span>
              <div>
                <h3 id="lm-delete-title">Delete this model?</h3>
                <p>
                  <strong>{shownDeleteModel.displayName}</strong> ({formatBytes(shownDeleteModel.sizeBytes)})
                  will be permanently deleted from the model folder
                  {shownDeleteModel.parts > 1 ? ' (all parts)' : ''}. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="lm-confirm-actions">
              <button
                className="btn btn-secondary btn-small"
                type="button"
                autoFocus
                onClick={() => setConfirmDeleteModel(null)}
                disabled={confirmBusy}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger btn-small"
                type="button"
                onClick={() => void deleteModelNow()}
                disabled={confirmBusy}
              >
                {confirmBusy ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                {confirmBusy ? 'Deleting…' : 'Delete model'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {removeConfirmPresence.mounted && shownRemoveDownload ? (
        <div
          className={`lm-confirm-overlay ${removeConfirmPresence.closing ? 'is-closing' : ''}`}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !confirmBusy && !removeConfirmPresence.closing) {
              setConfirmRemoveDownload(null)
            }
          }}
        >
          <div className="lm-confirm" role="alertdialog" aria-modal="true" aria-labelledby="lm-remove-title">
            <div className="lm-confirm-head">
              <span className="lm-confirm-icon">
                <Trash2 size={16} />
              </span>
              <div>
                <h3 id="lm-remove-title">
                  {shownRemoveDownload.status === 'completed' ? 'Delete this model file?' : 'Remove this download?'}
                </h3>
                <p>
                  {shownRemoveDownload.status === 'completed'
                    ? `${shownRemoveDownload.fileName} will be permanently deleted from the model folder and removed from My Models. This cannot be undone.`
                    : `The partial files for ${shownRemoveDownload.fileName} will be removed. You can download it again from Discover.`}
                </p>
              </div>
            </div>
            <div className="lm-confirm-actions">
              <button
                className="btn btn-secondary btn-small"
                type="button"
                autoFocus
                onClick={() => setConfirmRemoveDownload(null)}
                disabled={confirmBusy}
              >
                Cancel
              </button>
              <button
                className="btn btn-danger btn-small"
                type="button"
                onClick={() => void removeDownloadNow(shownRemoveDownload)}
                disabled={confirmBusy}
              >
                {confirmBusy ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                {confirmBusy
                  ? 'Removing…'
                  : shownRemoveDownload.status === 'completed'
                    ? 'Delete file'
                    : 'Remove download'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
