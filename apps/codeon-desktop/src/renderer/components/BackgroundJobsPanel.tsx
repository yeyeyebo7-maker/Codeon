import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  Bot,
  Code2,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Square,
  Terminal,
  Video,
} from 'lucide-react'
import { sanitizeError } from '../utils'

type BackgroundJob = {
  id: string
  kind: string
  status: string
  sessionID?: string
  label: string
  startedAt: number
  command?: string
  persistent?: boolean
  agent?: string
  description?: string
  path?: string
  childSessionID?: string
}

function jobIcon(kind: string) {
  if (kind === 'shell') return Terminal
  if (kind === 'subagent') return Bot
  if (kind === 'image') return ImageIcon
  if (kind === 'video') return Video
  return Code2
}

function kindLabel(kind: string): string {
  if (kind === 'shell') return 'Shell'
  if (kind === 'subagent') return 'Subagent'
  if (kind === 'image') return 'Image'
  if (kind === 'video') return 'Video'
  if (kind === 'codemode') return 'Code mode'
  return kind || 'Job'
}

function formatElapsed(startedAt: number): string {
  if (!startedAt) return ''
  const total = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds.toString().padStart(2, '0')}s`
  return `${seconds}s`
}

function formatStartTime(startedAt: number): string {
  if (!startedAt) return ''
  return new Date(startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function BackgroundJobsPanel() {
  const [jobs, setJobs] = useState<BackgroundJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    try {
      const result = await window.codeon.request('jobs.list', {})
      const next = Array.isArray(result?.jobs) ? (result.jobs as BackgroundJob[]) : []
      setJobs(next)
      setError(null)
    } catch (loadError) {
      setError(sanitizeError(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 2000)
    return () => window.clearInterval(timer)
  }, [load])

  const cancel = useCallback(
    async (id: string) => {
      setCancelling((previous) => new Set(previous).add(id))
      try {
        await window.codeon.request('jobs.cancel', { id })
        await load()
      } catch (cancelError) {
        setError(sanitizeError(cancelError))
      } finally {
        setCancelling((previous) => {
          const next = new Set(previous)
          next.delete(id)
          return next
        })
      }
    },
    [load],
  )

  const running = jobs.filter((job) => job.status === 'running')

  return (
    <div className="view-shell jobs-view">
      <div className="view-header">
        <div>
          <h1>Background jobs</h1>
          <p>Shell commands, subagents, and media jobs running in this Codeon engine. Updates every 2 seconds.</p>
        </div>
        <div className="view-header-actions">
          <button className="btn btn-secondary btn-small" type="button" onClick={() => void load()} title="Refresh now">
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="jobs-error" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="jobs-loading">
          <Loader2 size={16} className="spin" />
          <span>Loading background jobs…</span>
        </div>
      ) : running.length === 0 ? (
        <div className="view-empty">
          <span className="view-empty-icon">
            <Activity size={20} />
          </span>
          <h2>Nothing is running in the background</h2>
          <p>
            Long shell commands, subagent tasks, and image or video jobs show up here while they run. You can cancel them
            from this page.
          </p>
        </div>
      ) : (
        <div className="jobs-list">
          {running.map((job) => {
            const Icon = jobIcon(job.kind)
            const busy = cancelling.has(job.id)
            return (
              <div className="job-card" key={job.id} data-kind={job.kind}>
                <span className="job-icon">
                  <Icon size={16} />
                </span>
                <div className="job-main">
                  <div className="job-top">
                    <span className="job-kind">{kindLabel(job.kind)}</span>
                    {job.agent ? <span className="job-agent">{job.agent}</span> : null}
                    <span className="job-status">
                      <span className="job-pulse" />
                      Running
                    </span>
                  </div>
                  <div className="job-label" title={job.label}>
                    {job.label || kindLabel(job.kind)}
                  </div>
                  <div className="job-meta">
                    {job.startedAt ? <span>Started {formatStartTime(job.startedAt)}</span> : null}
                    {job.startedAt ? <span>{formatElapsed(job.startedAt)}</span> : null}
                    {job.sessionID ? <span title={job.sessionID}>Session {job.sessionID.slice(0, 10)}…</span> : null}
                    {job.persistent ? <span>Keeps running</span> : null}
                  </div>
                </div>
                <button
                  className="btn btn-secondary btn-small job-cancel"
                  type="button"
                  onClick={() => void cancel(job.id)}
                  disabled={busy}
                  title="Stop this background job"
                >
                  {busy ? <Loader2 size={12} className="spin" /> : <Square size={11} />}
                  {busy ? 'Stopping…' : 'Cancel'}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
