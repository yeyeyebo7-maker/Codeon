import { useRef, useState } from 'react'
import { Check, Image as ImageIcon, Palette, RotateCcw, Upload } from 'lucide-react'

import { BACKGROUNDS, DEFAULT_APPEARANCE, THEMES } from '../appearance'
import type { AppearanceSettings } from '../types'
import { FontSettings } from './FontSettings'

type AppearancePanelProps = {
  appearance: AppearanceSettings
  onChange: (patch: Partial<AppearanceSettings>) => void
  onError: (message: string) => void
}

const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

function backgroundPreviewStyle(css: string, id: string) {
  if (!css) return undefined
  return {
    backgroundImage: css,
    backgroundSize: id === 'grid' ? 'auto, 26px 26px, 26px 26px' : 'cover',
    backgroundPosition: 'center',
  }
}

export function AppearancePanel({ appearance, onChange, onError }: AppearancePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)

  const handleUpload = (file: File | undefined) => {
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      onError('Choose a PNG, JPG, WebP, or GIF image.')
      return
    }
    if (file.size > MAX_BACKGROUND_BYTES) {
      onError('Choose an image smaller than 5 MB.')
      return
    }
    setUploading(true)
    const reader = new FileReader()
    reader.onload = () => {
      setUploading(false)
      const result = typeof reader.result === 'string' ? reader.result : ''
      if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(result)) {
        onError('Could not read that image.')
        return
      }
      onChange({ backgroundImage: result, background: 'none' })
    }
    reader.onerror = () => {
      setUploading(false)
      onError('Could not read that image.')
    }
    reader.readAsDataURL(file)
  }

  return (
    <>
      <div className="settings-pane-head">
        <h2>Appearance</h2>
        <p>Change the look of the Codeon window: themes, fonts, and the UI background. Changes apply right away.</p>
      </div>

      <section className="settings-card">
        <div className="settings-card-head appearance-card-head">
          <div>
            <h3>
              <Palette size={15} /> Theme
            </h3>
            <p>Pick the color palette for the Codeon interface.</p>
          </div>
        </div>
        <div className="theme-grid" role="radiogroup" aria-label="Theme">
          {THEMES.map((theme) => {
            const active = appearance.theme === theme.id
            return (
              <button
                key={theme.id}
                className={`theme-card ${active ? 'active' : ''}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ theme: theme.id })}
                title={theme.description}
              >
                <span
                  className="theme-preview"
                  style={{ background: theme.colors.bg, borderColor: theme.colors.border }}
                  aria-hidden="true"
                >
                  <span className="theme-preview-side" style={{ background: theme.colors.bgSidebar }}>
                    <span style={{ background: theme.colors.bgHover }} />
                    <span style={{ background: theme.colors.bgActive }} />
                    <span style={{ background: theme.colors.bgHover }} />
                  </span>
                  <span className="theme-preview-main">
                    <span className="theme-preview-bubble" style={{ background: theme.colors.bgElevated }} />
                    <span className="theme-preview-accent" style={{ background: theme.colors.accent }} />
                    <span className="theme-preview-text" style={{ background: theme.colors.textSecondary }} />
                  </span>
                </span>
                <span className="theme-card-foot">
                  <span className="theme-card-name">{theme.name}</span>
                  {active ? <Check size={14} className="theme-card-check" /> : null}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="settings-card">
        <FontSettings
          typography={appearance.typography}
          onChange={(typography) => onChange({ typography })}
        />
      </section>

      <section className="settings-card">
        <div className="settings-card-head appearance-card-head">
          <div>
            <h3>
              <ImageIcon size={15} /> Background
            </h3>
            <p>Add an image or gradient behind the Codeon interface. This is the UI background, not a screenshot.</p>
          </div>
          <div className="appearance-head-actions">
            <input
              ref={fileInputRef}
              className="visually-hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(event) => {
                handleUpload(event.target.files?.[0])
                event.target.value = ''
              }}
            />
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              <Upload size={13} />
              {uploading ? 'Reading…' : 'Upload image'}
            </button>
          </div>
        </div>
        <div className="bg-grid" role="radiogroup" aria-label="Background">
          {BACKGROUNDS.map((preset) => {
            const active = !appearance.backgroundImage && appearance.background === preset.id
            return (
              <button
                key={preset.id}
                className={`bg-card ${active ? 'active' : ''}`}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ background: preset.id, backgroundImage: null })}
              >
                <span className="bg-preview" style={backgroundPreviewStyle(preset.css, preset.id)} aria-hidden="true">
                  {preset.id === 'none' ? <span className="bg-none-mark">None</span> : null}
                </span>
                <span className="bg-card-foot">
                  <span>{preset.name}</span>
                  {active ? <Check size={13} /> : null}
                </span>
              </button>
            )
          })}
          {appearance.backgroundImage ? (
            <button
              className="bg-card active"
              type="button"
              role="radio"
              aria-checked="true"
              onClick={() => fileInputRef.current?.click()}
              title="Replace background image"
            >
              <span
                className="bg-preview"
                style={{ backgroundImage: `url("${appearance.backgroundImage}")`, backgroundSize: 'cover' }}
                aria-hidden="true"
              />
              <span className="bg-card-foot">
                <span>Your image</span>
                <Check size={13} />
              </span>
            </button>
          ) : null}
        </div>
        {appearance.backgroundImage ? (
          <div className="appearance-inline-actions">
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={() => onChange({ backgroundImage: null })}
            >
              Remove image
            </button>
          </div>
        ) : null}
        <div className="appearance-slider-row">
          <div className="appearance-slider-label">
            <span>Background dim</span>
            <span className="appearance-value">{appearance.backgroundDim}%</span>
          </div>
          <input
            className="appearance-range"
            type="range"
            min={0}
            max={85}
            step={5}
            value={appearance.backgroundDim}
            onChange={(event) => onChange({ backgroundDim: Number(event.target.value) })}
            disabled={appearance.background === 'none' && !appearance.backgroundImage}
            aria-label="Background dim"
          />
          <div className="field-hint">Higher dim keeps chat text easier to read over the background.</div>
        </div>
        <div className="appearance-inline-actions">
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => onChange({ ...DEFAULT_APPEARANCE })}
          >
            <RotateCcw size={13} />
            Reset appearance
          </button>
        </div>
      </section>
    </>
  )
}
