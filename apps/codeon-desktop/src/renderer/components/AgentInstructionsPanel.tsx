import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Loader2, Save, Upload } from 'lucide-react'

import type { AgentInstructions } from '../types'

type AgentInstructionsPanelProps = {
  directory: string
  onError: (message: string) => void
}

const MAX_WORDS = 1_000_000

function countWords(value: string): number {
  const trimmed = value.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

export function AgentInstructionsPanel({ directory, onError }: AgentInstructionsPanelProps) {
  const [text, setText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [path, setPath] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const timerRef = useRef<number | null>(null)

  const flash = useCallback((message: string) => {
    setStatus(message)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setStatus(null)
    }, 2500)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    setLoading(true)
    setError(null)
    void window.codeon
      .request('instructions.get', { directory, scope: 'global' })
      .then((result: AgentInstructions) => {
        if (!mountedRef.current) return
        setText(result.text ?? '')
        setSavedText(result.text ?? '')
        setPath(result.path ?? '')
      })
      .catch((err) => {
        if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false)
      })
    return () => {
      mountedRef.current = false
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [directory])

  const words = useMemo(() => countWords(text), [text])
  const dirty = text !== savedText

  const save = async (value = text, announce = 'Agent instructions saved.') => {
    const valueWords = countWords(value)
    if (valueWords > MAX_WORDS) {
      setError(`This text has ${valueWords.toLocaleString()} words. The maximum is ${MAX_WORDS.toLocaleString()} words.`)
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const result = (await window.codeon.request('instructions.set', {
        directory,
        scope: 'global',
        text: value,
      })) as AgentInstructions
      if (!mountedRef.current) return true
      setText(result.text ?? value)
      setSavedText(result.text ?? value)
      setPath(result.path ?? path)
      flash(announce)
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onError(message)
      return false
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  const importMarkdown = async () => {
    setError(null)
    try {
      const picked = await window.codeon.pickMarkdownFile()
      if (!picked) return
      const pickedWords = countWords(picked.content)
      if (pickedWords > MAX_WORDS) {
        setError(`"${picked.name}" has ${pickedWords.toLocaleString()} words. The maximum is ${MAX_WORDS.toLocaleString()} words.`)
        return
      }
      setText(picked.content)
      await save(picked.content, `Imported ${picked.name}. Agent instructions saved.`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onError(message)
    }
  }

  return (
    <section className="settings-card agent-instructions-card">
      <div className="settings-card-head agent-instructions-head">
        <div>
          <h3>Agent instructions</h3>
          <p>
            Standing guidance for every new request. Up to {MAX_WORDS.toLocaleString()} words, typed or imported from a
            Markdown file.
          </p>
        </div>
        <div className="agent-instructions-actions">
          <button className="btn btn-secondary btn-small" type="button" onClick={() => void importMarkdown()} disabled={saving || loading}>
            <Upload size={13} />
            Import .md
          </button>
          <button className="btn btn-primary btn-small" type="button" onClick={() => void save()} disabled={saving || loading || !dirty}>
            {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
            Save
          </button>
        </div>
      </div>
      {loading ? (
        <div className="agent-instructions-loading">
          <Loader2 size={15} className="spin" />
          Loading instructions…
        </div>
      ) : (
        <>
          <textarea
            className="agent-instructions-input"
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              if (error) setError(null)
            }}
            spellCheck={false}
            placeholder="Describe how Codeon should work in your projects. For example: always run tests before saying a change is done."
            aria-label="Agent instructions"
          />
          <div className="agent-instructions-foot">
            <span className={words > MAX_WORDS ? 'over-limit' : ''}>
              {words.toLocaleString()} / {MAX_WORDS.toLocaleString()} words
            </span>
            {path ? (
              <span className="agent-instructions-path" title={path}>
                <FileText size={12} />
                {path}
              </span>
            ) : null}
            {status ? <span className="agent-instructions-status">{status}</span> : null}
          </div>
          {error ? <div className="skills-error">{error}</div> : null}
        </>
      )}
    </section>
  )
}
