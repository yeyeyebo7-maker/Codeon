import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  Check,
  Code2,
  FileCode2,
  Heading,
  LayoutDashboard,
  MessageSquare,
  RotateCcw,
  Search,
  Terminal,
  Type,
  X,
} from 'lucide-react'

import {
  DEFAULT_TYPOGRAPHY,
  FONTS,
  FONT_FILTERS,
  ROLE_RANGES,
  TYPOGRAPHY_ROLES,
  getFont,
  nearestWeight,
  normalizeTypography,
  weightLabel,
  type FontDef,
  type FontFilter,
} from '../appearance'
import type { TypographyRole, TypographyRoleSettings, TypographySettings } from '../types'

type FontSettingsProps = {
  typography: TypographySettings
  onChange: (next: TypographySettings) => void
}

const ROLE_ICONS: Record<TypographyRole, typeof Type> = {
  ui: LayoutDashboard,
  content: MessageSquare,
  heading: Heading,
  code: Code2,
  terminal: Terminal,
  editor: FileCode2,
}

function formatEm(value: number): string {
  if (!value) return '0em'
  const fixed = value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
  return `${fixed}em`
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function FontOption({
  font,
  active,
  onSelect,
}: {
  font: FontDef
  active: boolean
  onSelect: () => void
}) {
  const ref = useRef<HTMLButtonElement | null>(null)
  const [shown, setShown] = useState(active)

  useEffect(() => {
    if (active) setShown(true)
  }, [active])

  useEffect(() => {
    if (shown || !ref.current) return
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true)
          observer.disconnect()
        }
      },
      { rootMargin: '180px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [shown])

  return (
    <button
      ref={ref}
      className={`font-option ${active ? 'active' : ''}`}
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onSelect}
      title={font.note ? `${font.name} — ${font.note}` : font.name}
    >
      <span
        className={`font-option-sample category-${font.category}`}
        style={shown ? { fontFamily: font.stack, fontWeight: 500 } : undefined}
        aria-hidden="true"
      >
        Aa
      </span>
      <span className="font-option-text">
        <span className="font-option-name">{font.name}</span>
        <span className="font-option-meta">
          {font.system ? <span className="font-badge">System</span> : null}
          {font.variable ? <span className="font-badge">Variable</span> : null}
          {font.ligatures ? <span className="font-badge">Ligatures</span> : null}
          {font.note ? <span className="font-option-note">{font.note}</span> : null}
        </span>
      </span>
      {active ? <Check size={14} className="font-check" /> : null}
    </button>
  )
}

export function FontSettings({ typography, onChange }: FontSettingsProps) {
  const [role, setRole] = useState<TypographyRole>('ui')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FontFilter>('all')
  const [previewText, setPreviewText] = useState('')

  useEffect(() => {
    setQuery('')
    setFilter('all')
  }, [role])

  const counts = useMemo(() => {
    const result: Record<FontFilter, number> = { all: FONTS.length, sans: 0, mono: 0, serif: 0, system: 0, variable: 0 }
    for (const font of FONTS) {
      result[font.category] += 1
      if (font.system) result.system += 1
      if (font.variable) result.variable += 1
    }
    return result
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return FONTS.filter((font) => {
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'system'
            ? font.system
            : filter === 'variable'
              ? font.variable
              : font.category === filter
      if (!matchesFilter) return false
      if (!q) return true
      return `${font.name} ${font.id} ${font.category} ${font.note ?? ''}`.toLowerCase().includes(q)
    })
  }, [filter, query])

  const roleDef = TYPOGRAPHY_ROLES.find((item) => item.id === role) ?? TYPOGRAPHY_ROLES[0]!
  const roleSettings = typography[role] ?? DEFAULT_TYPOGRAPHY[role]
  const roleFont = getFont(roleSettings.font)
  const range = ROLE_RANGES[role]

  const updateRole = (patch: Partial<TypographyRoleSettings>) => {
    onChange({ ...typography, [role]: { ...roleSettings, ...patch } })
  }

  const selectFont = (font: FontDef) => {
    updateRole({ font: font.id, weight: nearestWeight(font, roleSettings.weight) })
  }

  const resetTypography = () => {
    onChange(normalizeTypography(DEFAULT_TYPOGRAPHY))
  }

  const resetRole = () => {
    onChange({ ...typography, [role]: { ...DEFAULT_TYPOGRAPHY[role] } })
  }

  const previewStyle: CSSProperties = {
    fontFamily: roleFont.stack,
    fontWeight: roleSettings.weight,
    fontSize: `${roleSettings.size}px`,
    lineHeight: roleSettings.lineHeight,
    letterSpacing: `${roleSettings.letterSpacing}em`,
    fontVariantLigatures: roleFont.ligatures ? 'common-ligatures contextual' : 'normal',
  }

  const showCode = Boolean(roleDef.mono) || roleFont.category === 'mono'
  const customPreview = previewText.trim()
  const sample = customPreview || roleDef.sample
  const Icon = ROLE_ICONS[role]

  const codeLines = [
    ...(!customPreview && role === 'terminal' ? [roleDef.sample] : []),
    'const response = await assistant.generate();',
    'function initializeApplication(config) { return config.enabled; }',
  ]
  const codePreviewLines = [
    ...(customPreview && !codeLines.includes(customPreview) ? [customPreview] : []),
    ...codeLines,
  ].join('\n')

  return (
    <>
      <div className="settings-card-head appearance-card-head">
        <div>
          <h3>
            <Type size={15} /> Typography
          </h3>
          <p>Choose a font, weight, size, line height, and letter spacing for each part of Codeon.</p>
        </div>
        <div className="appearance-head-actions">
          <button className="btn btn-secondary btn-small" type="button" onClick={resetRole} title="Reset this typography area">
            <RotateCcw size={13} />
            Reset {roleDef.label.toLowerCase()}
          </button>
          <button className="btn btn-secondary btn-small" type="button" onClick={resetTypography}>
            <RotateCcw size={13} />
            Reset typography
          </button>
        </div>
      </div>

      <div className="type-role-tabs" role="tablist" aria-label="Typography areas">
        {TYPOGRAPHY_ROLES.map((item) => {
          const ItemIcon = ROLE_ICONS[item.id]
          const settings = typography[item.id] ?? DEFAULT_TYPOGRAPHY[item.id]
          const font = getFont(settings.font)
          const active = role === item.id
          return (
            <button
              key={item.id}
              className={`type-role-tab ${active ? 'active' : ''}`}
              type="button"
              role="tab"
              aria-selected={active}
              title={item.description}
              onClick={() => setRole(item.id)}
            >
              <ItemIcon size={15} />
              <span className="type-role-text">
                <span className="type-role-label">{item.label}</span>
                <span className="type-role-font">
                  {font.name} · {settings.weight}
                </span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="type-role-head">
        <div>
          <div className="type-role-title">
            <Icon size={14} /> {roleDef.label} font
          </div>
          <div className="field-hint">{roleDef.description}</div>
        </div>
        <span className="type-current-pill" title="Current font">
          <span style={{ fontFamily: roleFont.stack, fontWeight: 600 }}>Aa</span>
          {roleFont.name}
        </span>
      </div>

      <div className="font-library">
        <div className="font-library-toolbar">
          <div className="provider-search font-search">
            <Search size={14} />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${FONTS.length} fonts`}
              aria-label="Search fonts"
            />
            {query ? (
              <button className="popover-search-clear" type="button" onClick={() => setQuery('')} aria-label="Clear font search">
                <X size={13} />
              </button>
            ) : null}
          </div>
        </div>
        <div className="font-filters" role="group" aria-label="Font categories">
          {FONT_FILTERS.map((item) => (
            <button
              key={item.id}
              className={`font-filter ${filter === item.id ? 'active' : ''}`}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span className="font-filter-count">{counts[item.id]}</span>
            </button>
          ))}
        </div>
        {filtered.length === 0 ? (
          <div className="font-library-empty">No fonts match “{query}” in this category.</div>
        ) : (
          <div className="font-library-list" role="radiogroup" aria-label={`${roleDef.label} font`}>
            {filtered.map((font) => (
              <FontOption
                key={font.id}
                font={font}
                active={font.id === roleSettings.font}
                onSelect={() => selectFont(font)}
              />
            ))}
          </div>
        )}
        <div className="field-hint font-library-hint">
          {roleFont.system
            ? 'This font uses the copy installed on your computer. Codeon shows a close fallback if it is missing.'
            : 'Bundled with Codeon and loaded from disk only when used.'}
          {roleFont.italic ? ' Italic is available.' : ''}
        </div>
      </div>

      <div className="type-controls">
        <label className="type-control">
          <span className="type-control-label">
            Weight <span className="appearance-value">{roleSettings.weight}</span>
          </span>
          <select
            className="text-input type-select"
            value={roleSettings.weight}
            onChange={(event) => updateRole({ weight: Number(event.target.value) })}
            aria-label={`${roleDef.label} font weight`}
          >
            {roleFont.weights.map((weight) => (
              <option key={weight} value={weight}>
                {weightLabel(weight)}
              </option>
            ))}
          </select>
          <span className="field-hint">
            {roleFont.variable
              ? `Variable font · supports ${roleFont.weights[0]}–${roleFont.weights[roleFont.weights.length - 1]}`
              : 'Static weights available for this font'}
          </span>
        </label>
        <label className="type-control">
          <span className="type-control-label">
            Size <span className="appearance-value">{formatNumber(roleSettings.size)}px</span>
          </span>
          <input
            className="appearance-range"
            type="range"
            min={range.size[0]}
            max={range.size[1]}
            step={0.5}
            value={roleSettings.size}
            onChange={(event) => updateRole({ size: Number(event.target.value) })}
            aria-label={`${roleDef.label} font size`}
          />
          <span className="field-hint">
            {range.size[0]}–{range.size[1]}px
          </span>
        </label>
        <label className="type-control">
          <span className="type-control-label">
            Line height <span className="appearance-value">{roleSettings.lineHeight.toFixed(2)}</span>
          </span>
          <input
            className="appearance-range"
            type="range"
            min={range.lineHeight[0]}
            max={range.lineHeight[1]}
            step={0.05}
            value={roleSettings.lineHeight}
            onChange={(event) => updateRole({ lineHeight: Number(event.target.value) })}
            aria-label={`${roleDef.label} line height`}
          />
          <span className="field-hint">
            {range.lineHeight[0].toFixed(2)}–{range.lineHeight[1].toFixed(2)}
          </span>
        </label>
        <label className="type-control">
          <span className="type-control-label">
            Letter spacing <span className="appearance-value">{formatEm(roleSettings.letterSpacing)}</span>
          </span>
          <input
            className="appearance-range"
            type="range"
            min={range.letterSpacing[0]}
            max={range.letterSpacing[1]}
            step={0.005}
            value={roleSettings.letterSpacing}
            onChange={(event) => updateRole({ letterSpacing: Number(event.target.value) })}
            aria-label={`${roleDef.label} letter spacing`}
          />
          <span className="field-hint">
            {formatEm(range.letterSpacing[0])}–{formatEm(range.letterSpacing[1])}
          </span>
        </label>
      </div>

      <div className="type-preview">
        <div className="type-preview-head">
          <div className="type-preview-head-text">
            <span className="type-preview-kicker">Live preview</span>
            <span className="type-preview-meta">
              {roleDef.label} · {roleFont.name} · {weightLabel(roleSettings.weight)} · {formatNumber(roleSettings.size)}px /{' '}
              {roleSettings.lineHeight.toFixed(2)} / {formatEm(roleSettings.letterSpacing)}
            </span>
          </div>
          <label className="type-preview-input-wrap">
            <span className="visually-hidden">Preview text</span>
            <input
              className="text-input type-preview-input"
              type="text"
              value={previewText}
              onChange={(event) => setPreviewText(event.target.value)}
              placeholder="Edit preview text…"
            />
          </label>
        </div>

        {showCode ? (
          <>
            <pre className="type-preview-code" style={previewStyle} tabIndex={0}>
              {codePreviewLines}
            </pre>
            <div className="type-preview-caption">
              {roleFont.ligatures
                ? 'Programming ligatures are enabled for this font.'
                : 'This font does not include programming ligatures.'}{' '}
              The quick brown fox jumps over the lazy dog.
            </div>
          </>
        ) : (
          <div className="type-preview-body">
            <div className="type-preview-sample" style={previewStyle}>
              {sample}
            </div>
            <div className="type-preview-sample secondary" style={previewStyle}>
              {role === 'ui'
                ? 'How can I help you today?'
                : 'The quick brown fox jumps over the lazy dog.'}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
