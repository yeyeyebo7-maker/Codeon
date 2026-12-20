import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  CircleAlert,
  FileDiff as FileDiffIcon,
  FolderOpen,
  GitBranch,
  Loader2,
  RefreshCw,
} from 'lucide-react'

import type { FileDiff, ProjectInfo, VcsInfo } from '../types'
import { fileStatusLabel, sanitizeError } from '../utils'
import { DiffView } from './DiffView'

type CodeReviewProps = {
  project: ProjectInfo | null
  sessionDiffs: FileDiff[]
  onOpenProject: () => void
  onError: (message: string) => void
}

type ReviewTab = 'working' | 'chat'

function statusClass(status: string): string {
  if (status === 'added') return 'status-added'
  if (status === 'deleted') return 'status-deleted'
  return 'status-modified'
}

export function CodeReview({ project, sessionDiffs, onOpenProject, onError }: CodeReviewProps) {
  const [vcs, setVcs] = useState<VcsInfo | null>(null)
  const [diffs, setDiffs] = useState<FileDiff[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notGit, setNotGit] = useState(false)
  const [initializing, setInitializing] = useState(false)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [tab, setTab] = useState<ReviewTab>('working')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    if (!project) {
      setVcs(null)
      setDiffs([])
      setError(null)
      setNotGit(false)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    setNotGit(false)
    void (async () => {
      try {
        const [vcsResult, diffResult] = await Promise.all([
          window.codeon.request('vcs.get', { directory: project.path }),
          window.codeon.request('vcs.diff', { directory: project.path, mode: 'working' }),
        ])
        if (cancelled) return
        const vcsData = (vcsResult?.vcs ?? null) as VcsInfo | null
        setVcs(vcsData)
        if (!vcsData?.provider) {
          setNotGit(true)
          setDiffs([])
          return
        }
        setDiffs((diffResult?.diffs ?? []) as FileDiff[])
      } catch (err) {
        if (cancelled) return
        const message = sanitizeError(err)
        setError(message)
        setVcs(null)
        setDiffs([])
        if (/not a git|not a repository|git repository|no such file|enoent|not found|does not exist/i.test(message)) {
          setNotGit(true)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [project, refreshKey])

  const activeDiffs = tab === 'chat' ? sessionDiffs : diffs

  useEffect(() => {
    if (activeDiffs.length === 0) {
      setSelectedFile(null)
      return
    }
    if (!selectedFile || !activeDiffs.some((diff) => diff.file === selectedFile)) {
      setSelectedFile(activeDiffs[0]!.file)
    }
  }, [activeDiffs, selectedFile])

  const selectedDiff = useMemo(
    () => activeDiffs.find((diff) => diff.file === selectedFile) ?? activeDiffs[0] ?? null,
    [activeDiffs, selectedFile],
  )

  const initializeGit = async () => {
    if (!project) return
    setInitializing(true)
    try {
      await window.codeon.request('vcs.init', { directory: project.path })
      setRefreshKey((value) => value + 1)
    } catch (err) {
      onError(sanitizeError(err))
    } finally {
      setInitializing(false)
    }
  }

  const branch = typeof vcs?.branch?.current === 'string' ? vcs.branch.current : null

  return (
    <div className="view-shell review-view">
      <div className="view-header">
        <div>
          <h1>Code Review</h1>
          <p>
            {project ? project.name : 'No project open'}
            {branch ? ` · ${branch}` : ''}
          </p>
        </div>
        <div className="view-header-actions">
          {project ? (
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => setRefreshKey((value) => value + 1)}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
              Refresh
            </button>
          ) : null}
        </div>
      </div>

      {!project ? (
        <div className="view-empty">
          <span className="view-empty-icon">
            <GitBranch size={26} />
          </span>
          <h2>Open a project to review changes</h2>
          <p>Code Review shows the real Git working diff for your project folder.</p>
          <button className="btn btn-primary" type="button" onClick={onOpenProject}>
            <FolderOpen size={15} />
            Open project
          </button>
        </div>
      ) : loading ? (
        <div className="view-empty">
          <Loader2 size={24} className="spin" />
          <p>Reading changes…</p>
        </div>
      ) : notGit ? (
        <div className="view-empty">
          <span className="view-empty-icon">
            <GitBranch size={26} />
          </span>
          <h2>This folder is not a Git repository</h2>
          <p>Initialize Git to track changes and review diffs in Codeon.</p>
          <div className="view-empty-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => void initializeGit()}
              disabled={initializing}
            >
              {initializing ? <Loader2 size={15} className="spin" /> : <GitBranch size={15} />}
              {initializing ? 'Initializing…' : 'Initialize Git'}
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setRefreshKey((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        </div>
      ) : error ? (
        <div className="view-empty">
          <span className="view-empty-icon error">
            <CircleAlert size={26} />
          </span>
          <h2>Could not read changes</h2>
          <p>{error}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => setRefreshKey((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="review-tabs" role="tablist" aria-label="Review scope">
            <button
              className={`review-tab ${tab === 'working' ? 'active' : ''}`}
              type="button"
              role="tab"
              aria-selected={tab === 'working'}
              onClick={() => setTab('working')}
            >
              Working changes
              <span className="tab-count">{diffs.length}</span>
            </button>
            {sessionDiffs.length > 0 ? (
              <button
                className={`review-tab ${tab === 'chat' ? 'active' : ''}`}
                type="button"
                role="tab"
                aria-selected={tab === 'chat'}
                onClick={() => setTab('chat')}
              >
                This chat
                <span className="tab-count">{sessionDiffs.length}</span>
              </button>
            ) : null}
          </div>

          {activeDiffs.length === 0 ? (
            <div className="view-empty">
              <span className="view-empty-icon">
                <Check size={26} />
              </span>
              <h2>{tab === 'chat' ? 'No changes in this chat' : 'No uncommitted changes'}</h2>
              <p>
                {tab === 'chat'
                  ? 'File changes from the current chat will appear here.'
                  : 'The working tree is clean. New edits will show up here.'}
              </p>
            </div>
          ) : (
            <div className="review-layout" key={tab}>
              <div className="review-files" role="listbox" aria-label="Changed files">
                {activeDiffs.map((diff) => {
                  const active = selectedDiff?.file === diff.file
                  return (
                    <button
                      key={diff.file}
                      className={`review-file ${active ? 'active' : ''}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => setSelectedFile(diff.file)}
                      title={diff.file}
                    >
                      <span className="review-file-top">
                        <span className={`status-badge ${statusClass(diff.status)}`}>
                          {fileStatusLabel(diff.status)}
                        </span>
                        <span className="review-file-stats">
                          <span className="stat-add">+{diff.additions}</span>
                          <span className="stat-del">-{diff.deletions}</span>
                        </span>
                      </span>
                      <span className="review-file-name">{diff.file}</span>
                    </button>
                  )
                })}
              </div>
              <div className="review-diff-pane" key={selectedDiff?.file ?? 'empty'}>
                {selectedDiff ? (
                  <>
                    <div className="review-diff-head">
                      <span className="review-diff-file">
                        <FileDiffIcon size={15} />
                        {selectedDiff.file}
                      </span>
                      <span className="review-diff-meta">
                        <span className={`status-badge ${statusClass(selectedDiff.status)}`}>
                          {fileStatusLabel(selectedDiff.status)}
                        </span>
                        <span className="stat-add">+{selectedDiff.additions}</span>
                        <span className="stat-del">-{selectedDiff.deletions}</span>
                      </span>
                    </div>
                    <DiffView patch={selectedDiff.patch} />
                  </>
                ) : (
                  <div className="view-empty">
                    <p>Select a file to view its diff.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
