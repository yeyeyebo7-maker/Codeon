import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FolderOpen, Loader2, Plus, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react'

import type { SkillInfo } from '../types'
import { usePresence } from './Presence'

type SkillsPanelProps = {
  directory: string
  onError: (message: string) => void
}

type SkillsResponse = {
  skills: SkillInfo[]
  searchRoots?: { user: string; project: string[] }
}

const SCOPE_LABEL: Record<SkillInfo['scope'], string> = {
  user: 'User',
  project: 'Project',
  builtin: 'Built-in',
}

export function SkillsPanel({ directory, onError }: SkillsPanelProps) {
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [roots, setRoots] = useState<SkillsResponse['searchRoots'] | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [discoverOpen, setDiscoverOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [scope, setScope] = useState<'user' | 'project'>('user')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const discoverPresence = usePresence(discoverOpen, 180)
  const createPresence = usePresence(createOpen, 180)
  const mountedRef = useRef(true)
  const statusTimerRef = useRef<number | null>(null)

  const showStatus = useCallback((message: string) => {
    setStatus(message)
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current)
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null
      setStatus(null)
    }, 2500)
  }, [])

  const applyResponse = useCallback((response: SkillsResponse) => {
    setSkills(Array.isArray(response.skills) ? response.skills : [])
    if (response.searchRoots) setRoots(response.searchRoots)
  }, [])

  const load = useCallback(
    async (announce = false) => {
      setLoading(true)
      setError(null)
      try {
        const response = (await window.codeon.request('skills.list', { directory })) as SkillsResponse
        if (!mountedRef.current) return
        applyResponse(response)
        if (announce) showStatus(`Scanned user and project skills (${response.skills.length} found).`)
      } catch (err) {
        if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    },
    [applyResponse, directory, showStatus],
  )

  useEffect(() => {
    mountedRef.current = true
    void load()
    return () => {
      mountedRef.current = false
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current)
    }
  }, [load])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return skills
    return skills.filter((skill) =>
      `${skill.name} ${skill.id} ${skill.description} ${skill.scope}`.toLowerCase().includes(needle),
    )
  }, [query, skills])

  const createSkill = async () => {
    if (!name.trim()) {
      setError('Enter a skill name.')
      return
    }
    if (!content.trim()) {
      setError('Write the skill instructions first.')
      return
    }
    setBusy('create')
    setError(null)
    try {
      const response = (await window.codeon.request('skills.create', {
        directory,
        scope,
        name: name.trim(),
        description: description.trim(),
        content,
      })) as SkillsResponse
      if (!mountedRef.current) return
      applyResponse(response)
      setName('')
      setDescription('')
      setContent('')
      setCreateOpen(false)
      showStatus(`Created skill "${name.trim()}".`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onError(message)
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const uploadSkill = async () => {
    setBusy('upload')
    setError(null)
    try {
      const picked = await window.codeon.pickMarkdownFile()
      if (!picked) return
      const response = (await window.codeon.request('skills.upload', {
        directory,
        scope,
        fileName: picked.name,
        content: picked.content,
      })) as SkillsResponse & { skill?: SkillInfo }
      if (!mountedRef.current) return
      applyResponse(response)
      showStatus(`Installed skill "${response.skill?.name ?? picked.name}".`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onError(message)
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  const deleteSkill = async (skill: SkillInfo) => {
    if (confirmDelete !== skill.id) {
      setConfirmDelete(skill.id)
      return
    }
    setConfirmDelete(null)
    setBusy(`delete:${skill.id}`)
    setError(null)
    try {
      const response = (await window.codeon.request('skills.delete', {
        directory,
        scope: skill.scope === 'project' ? 'project' : 'user',
        id: skill.id,
      })) as SkillsResponse
      if (!mountedRef.current) return
      applyResponse(response)
      showStatus(`Removed skill "${skill.name}".`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onError(message)
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  return (
    <>
      <div className="settings-pane-head">
        <h2>Skills</h2>
        <p>Skills teach Codeon repeatable workflows. User skills apply everywhere; project skills apply in this project.</p>
      </div>

      <section className="settings-card skills-toolbar-card">
        <div className="skills-toolbar">
          <div className="skills-search">
            <Search size={14} />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search skills"
              aria-label="Search skills"
            />
            {query ? (
              <button className="icon-btn" type="button" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={13} />
              </button>
            ) : null}
          </div>
          <div className="skills-actions">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => {
                setDiscoverOpen((value) => !value)
                void load(true)
              }}
              disabled={loading || Boolean(busy)}
            >
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
              Discover
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => setCreateOpen((value) => !value)}
            >
              <Plus size={13} />
              Create
            </button>
            <button
              className="btn btn-primary btn-small"
              type="button"
              onClick={() => void uploadSkill()}
              disabled={Boolean(busy)}
            >
              {busy === 'upload' ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
              Upload
            </button>
          </div>
        </div>

        {discoverPresence.mounted ? (
          <div className={`skills-discover ${discoverPresence.closing ? 'is-closing' : ''}`}>
            <div className="skills-discover-row">
              <span className="skills-discover-label">User library</span>
              <span className="skills-discover-path">{roots?.user ?? 'Loading…'}</span>
            </div>
            {(roots?.project ?? []).map((root) => (
              <div className="skills-discover-row" key={root}>
                <span className="skills-discover-label">Project search</span>
                <span className="skills-discover-path">{root}</span>
              </div>
            ))}
            <p>Discover reads skills from these folders. No remote marketplace is used.</p>
          </div>
        ) : null}

        {createPresence.mounted ? (
          <div className={`skills-create ${createPresence.closing ? 'is-closing' : ''}`}>
            <div className="skills-create-row">
              <label className="settings-field">
                <span>Name</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="release-check"
                  disabled={busy === 'create'}
                />
              </label>
              <label className="settings-field">
                <span>Scope</span>
                <select
                  value={scope}
                  onChange={(event) => setScope(event.target.value === 'project' ? 'project' : 'user')}
                  disabled={busy === 'create'}
                >
                  <option value="user">User</option>
                  <option value="project">This project</option>
                </select>
              </label>
            </div>
            <label className="settings-field">
              <span>Description</span>
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="When Codeon should use this skill"
                disabled={busy === 'create'}
              />
            </label>
            <label className="settings-field">
              <span>Instructions</span>
              <textarea
                rows={6}
                value={content}
                onChange={(event) => setContent(event.target.value)}
                placeholder="Steps, checks, and commands for this workflow."
                disabled={busy === 'create'}
              />
            </label>
            <div className="skills-create-actions">
              <button className="btn btn-primary btn-small" type="button" onClick={() => void createSkill()} disabled={busy === 'create'}>
                {busy === 'create' ? <Loader2 size={13} className="spin" /> : null}
                Save skill
              </button>
              <button className="btn btn-ghost btn-small" type="button" onClick={() => setCreateOpen(false)} disabled={busy === 'create'}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {error ? <div className="skills-error">{error}</div> : null}
        {status ? <div className="skills-status">{status}</div> : null}
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <h3>Installed skills</h3>
          <p>{filtered.length === skills.length ? `${skills.length} installed` : `${filtered.length} of ${skills.length} shown`}</p>
        </div>
        {loading && skills.length === 0 ? (
          <div className="skills-empty">
            <Loader2 size={16} className="spin" />
            <span>Loading skills…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="skills-empty">
            <FolderOpen size={22} />
            <div className="skills-empty-title">{skills.length === 0 ? 'No skills installed yet' : 'No skills match your search'}</div>
            <p>
              {skills.length === 0
                ? 'Create a skill, upload a SKILL.md file, or add one under .agents/skills in this project.'
                : 'Try a different name or description.'}
            </p>
            {skills.length === 0 ? (
              <div className="skills-empty-actions">
                <button className="btn btn-primary btn-small" type="button" onClick={() => setCreateOpen(true)}>
                  <Plus size={13} /> Create skill
                </button>
                <button className="btn btn-secondary btn-small" type="button" onClick={() => void uploadSkill()}>
                  <Upload size={13} /> Upload SKILL.md
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="skills-list">
            {filtered.map((skill) => (
              <div className="skills-row" key={`${skill.scope}:${skill.id}`}>
                <div className="skills-row-main">
                  <div className="skills-row-title">
                    <span className="skills-name">{skill.name}</span>
                    <span className={`skills-badge skills-badge-${skill.scope}`}>{SCOPE_LABEL[skill.scope]}</span>
                  </div>
                  <div className="skills-row-description">{skill.description || 'No description'}</div>
                  {skill.path ? <div className="skills-row-path">{skill.path}</div> : null}
                </div>
                {skill.scope === 'builtin' ? null : (
                  <button
                    className={`btn btn-ghost btn-small ${confirmDelete === skill.id ? 'danger' : ''}`}
                    type="button"
                    onClick={() => void deleteSkill(skill)}
                    onBlur={() => setConfirmDelete((value) => (value === skill.id ? null : value))}
                    disabled={busy === `delete:${skill.id}`}
                    title="Remove this skill"
                  >
                    {busy === `delete:${skill.id}` ? (
                      <Loader2 size={13} className="spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                    {confirmDelete === skill.id ? 'Confirm remove' : 'Remove'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
