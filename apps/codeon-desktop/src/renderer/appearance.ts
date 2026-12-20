import type { AppearanceSettings, TypographyRole, TypographyRoleSettings, TypographySettings } from './types'

export type ThemeColors = {
  bg: string
  bgSidebar: string
  bgElevated: string
  bgHover: string
  bgActive: string
  bgInset: string
  border: string
  borderStrong: string
  text: string
  textSecondary: string
  textMuted: string
  accent: string
  accentHover: string
}

export type ThemeDef = {
  id: string
  name: string
  description: string
  colors: ThemeColors
}

export type FontCategory = 'sans' | 'mono' | 'serif'

export type FontDef = {
  id: string
  name: string
  stack: string
  category: FontCategory
  variable: boolean
  system: boolean
  weights: number[]
  italic: boolean
  ligatures?: boolean
  note?: string
}

export type BackgroundDef = {
  id: string
  name: string
  css: string
}

export type FontFilter = 'all' | 'sans' | 'mono' | 'serif' | 'system' | 'variable'

export const FONT_FILTERS: Array<{ id: FontFilter; label: string }> = [
  { id: 'all', label: 'All fonts' },
  { id: 'sans', label: 'Sans-serif' },
  { id: 'mono', label: 'Monospace' },
  { id: 'serif', label: 'Serif' },
  { id: 'system', label: 'System fonts' },
  { id: 'variable', label: 'Variable fonts' },
]

export const WEIGHT_NAMES: Record<number, string> = {
  100: 'Thin',
  200: 'Extra Light',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semibold',
  700: 'Bold',
  800: 'Extra Bold',
  900: 'Black',
}

export type TypographyRoleDef = {
  id: TypographyRole
  label: string
  description: string
  sample: string
  mono?: boolean
}

export const TYPOGRAPHY_ROLES: TypographyRoleDef[] = [
  {
    id: 'ui',
    label: 'Interface',
    description: 'Sidebar, menus, buttons, and settings.',
    sample: 'The quick brown fox jumps over the lazy dog.',
  },
  {
    id: 'content',
    label: 'Chat',
    description: 'Messages, replies, and the message box.',
    sample: 'How can I help you today?',
  },
  {
    id: 'heading',
    label: 'Headings',
    description: 'Page titles and markdown headings.',
    sample: 'Build, fix, and explain code with Codeon',
  },
  {
    id: 'code',
    label: 'Code',
    description: 'Code blocks, inline code, and tool input.',
    sample: 'const response = await assistant.generate();',
    mono: true,
  },
  {
    id: 'terminal',
    label: 'Terminal',
    description: 'Shell commands and terminal output.',
    sample: 'npm run build -- --watch',
    mono: true,
  },
  {
    id: 'editor',
    label: 'Editor',
    description: 'Diffs and code review panes.',
    sample: 'function initializeApplication(config) { return config.enabled; }',
    mono: true,
  },
]

export const ROLE_RANGES: Record<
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

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  ui: { font: 'inter', weight: 400, size: 14, lineHeight: 1.5, letterSpacing: -0.006 },
  content: { font: 'inter', weight: 400, size: 14, lineHeight: 1.6, letterSpacing: -0.003 },
  heading: { font: 'inter', weight: 600, size: 26, lineHeight: 1.25, letterSpacing: -0.02 },
  code: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.55, letterSpacing: 0 },
  terminal: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.5, letterSpacing: 0 },
  editor: { font: 'jetbrains-mono', weight: 400, size: 13, lineHeight: 1.55, letterSpacing: 0 },
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'codeon',
  font: 'inter',
  fontSize: 14,
  background: 'none',
  backgroundImage: null,
  backgroundDim: 35,
  typography: DEFAULT_TYPOGRAPHY,
}

function weightsInRange(min: number, max: number): number[] {
  const out: number[] = []
  for (let weight = 100; weight <= 900; weight += 100) {
    if (weight >= min && weight <= max) out.push(weight)
  }
  return out
}

const SANS_FALLBACK = "'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif"
const MONO_FALLBACK = "'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace"
const SERIF_FALLBACK = "Georgia, 'Times New Roman', serif"

function bundledStack(family: string, category: FontCategory): string {
  const fallback = category === 'mono' ? MONO_FALLBACK : category === 'serif' ? SERIF_FALLBACK : SANS_FALLBACK
  return `'${family}', ${fallback}`
}

const sans = (
  id: string,
  name: string,
  family: string,
  weights: number[],
  variable: boolean,
  note?: string,
  italic = true,
): FontDef => ({
  id,
  name,
  stack: bundledStack(family, 'sans'),
  category: 'sans',
  variable,
  system: false,
  weights,
  italic,
  ...(note ? { note } : {}),
})

const mono = (
  id: string,
  name: string,
  family: string,
  weights: number[],
  variable: boolean,
  options?: { italic?: boolean; ligatures?: boolean; note?: string },
): FontDef => ({
  id,
  name,
  stack: bundledStack(family, 'mono'),
  category: 'mono',
  variable,
  system: false,
  weights,
  italic: options?.italic ?? false,
  ...(options?.ligatures ? { ligatures: true } : {}),
  ...(options?.note ? { note: options.note } : {}),
})

const serif = (id: string, name: string, family: string, weights: number[], variable: boolean, note?: string): FontDef => ({
  id,
  name,
  stack: bundledStack(family, 'serif'),
  category: 'serif',
  variable,
  system: false,
  weights,
  italic: true,
  ...(note ? { note } : {}),
})

export const FONTS: FontDef[] = [
  // Existing options, kept for compatibility with saved settings.
  {
    id: 'inter',
    name: 'Inter',
    stack: `'Inter', ${SANS_FALLBACK}`,
    category: 'sans',
    variable: true,
    system: false,
    weights: weightsInRange(100, 900),
    italic: true,
    note: 'OpenAI / Codex-style pick',
  },
  sans('inter-display', 'Inter Display', 'Inter Display', [400, 500, 600, 700], false),
  sans('dm-sans', 'DM Sans', 'DM Sans', weightsInRange(100, 900), true, 'Claude-style alternative (not Anthropic Sans)'),
  sans('google-sans', 'Google Sans', 'Google Sans', [400, 500, 600, 700], true),
  sans('google-sans-flex', 'Google Sans Flex', 'Google Sans Flex', weightsInRange(100, 900), true, undefined, false),
  sans('geist', 'Geist', 'Geist', weightsInRange(100, 900), true, 'OpenAI / Codex-style pick'),
  sans('geist-sans', 'Geist Sans', 'Geist Sans', [400, 500, 600, 700], false, undefined, false),
  sans('ibm-plex-sans', 'IBM Plex Sans', 'IBM Plex Sans', weightsInRange(100, 700), true, 'Developer-tool pick'),
  sans('roboto', 'Roboto', 'Roboto', weightsInRange(100, 900), true),
  sans('roboto-flex', 'Roboto Flex', 'Roboto Flex', weightsInRange(100, 900), true, undefined, false),
  sans('manrope', 'Manrope', 'Manrope', weightsInRange(200, 800), true, 'Developer-tool pick', false),
  sans('plus-jakarta-sans', 'Plus Jakarta Sans', 'Plus Jakarta Sans', weightsInRange(200, 800), true),
  sans('public-sans', 'Public Sans', 'Public Sans', weightsInRange(100, 900), true),
  sans('outfit', 'Outfit', 'Outfit', weightsInRange(100, 900), true, undefined, false),
  sans('space-grotesk', 'Space Grotesk', 'Space Grotesk', weightsInRange(300, 700), true, 'Developer-tool pick', false),
  sans(
    'source-sans-3',
    'Source Sans 3',
    'Source Sans 3',
    weightsInRange(200, 900),
    true,
    'Claude-style alternative (not Anthropic Sans)',
  ),
  {
    id: 'sf-pro-display',
    name: 'SF Pro Display',
    stack: "'SF Pro Display', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: weightsInRange(100, 900),
    italic: true,
    note: 'Apple system font (not bundled)',
  },
  {
    id: 'sf-pro-text',
    name: 'SF Pro Text',
    stack: "'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: weightsInRange(100, 900),
    italic: true,
    note: 'Apple system font (not bundled)',
  },
  {
    id: 'arial',
    name: 'Arial',
    stack: "Arial, 'Helvetica Neue', Helvetica, sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'DeepSeek-style pick · system font',
  },
  {
    id: 'helvetica-neue',
    name: 'Helvetica Neue',
    stack: "'Helvetica Neue', Helvetica, Arial, sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: [300, 400, 500, 700],
    italic: true,
    note: 'System font',
  },
  {
    id: 'system',
    name: 'System UI',
    stack: `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`,
    category: 'sans',
    variable: false,
    system: true,
    weights: [400, 500, 600, 700],
    italic: true,
    note: 'OpenAI / Codex / DeepSeek-style pick',
  },
  {
    id: 'segoe',
    name: 'Segoe UI',
    stack: "'Segoe UI Variable', 'Segoe UI', Tahoma, sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: [300, 400, 500, 600, 700],
    italic: true,
    note: 'Windows system font',
  },
  {
    id: 'rounded',
    name: 'Trebuchet',
    stack: "'Trebuchet MS', Verdana, Tahoma, sans-serif",
    category: 'sans',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'System font',
  },

  // Monospace
  mono('jetbrains-mono', 'JetBrains Mono', 'JetBrains Mono', weightsInRange(100, 800), true, {
    italic: true,
    ligatures: true,
    note: 'Default code font · ligatures',
  }),
  mono('dm-mono', 'DM Mono', 'DM Mono', [300, 400, 500], false, { italic: true }),
  mono('geist-mono', 'Geist Mono', 'Geist Mono', weightsInRange(100, 900), true, { italic: true }),
  mono('ibm-plex-mono', 'IBM Plex Mono', 'IBM Plex Mono', [400, 500, 600, 700], false, { italic: true }),
  mono('fira-code', 'Fira Code', 'Fira Code', weightsInRange(300, 700), true, { ligatures: true, note: 'Ligatures' }),
  mono('fira-mono', 'Fira Mono', 'Fira Mono', [400, 500, 700], false),
  mono('cascadia-code', 'Cascadia Code', 'Cascadia Code', weightsInRange(200, 700), true, {
    italic: true,
    ligatures: true,
    note: 'Ligatures',
  }),
  mono('cascadia-mono', 'Cascadia Mono', 'Cascadia Mono', weightsInRange(200, 700), true, { italic: true }),
  mono('source-code-pro', 'Source Code Pro', 'Source Code Pro', weightsInRange(200, 900), true, { italic: true }),
  mono('inconsolata', 'Inconsolata', 'Inconsolata', weightsInRange(200, 900), true),
  mono('roboto-mono', 'Roboto Mono', 'Roboto Mono', weightsInRange(100, 700), true, { italic: true }),
  mono('space-mono', 'Space Mono', 'Space Mono', [400, 700], false, { italic: true }),
  mono('ubuntu-mono', 'Ubuntu Mono', 'Ubuntu Mono', [400, 700], false, { italic: true }),
  {
    id: 'sf-mono',
    name: 'SF Mono',
    stack: "'SF Mono', ui-monospace, Menlo, Monaco, Consolas, monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [300, 400, 500, 600, 700],
    italic: false,
    note: 'Apple system font (not bundled)',
  },
  {
    id: 'menlo',
    name: 'Menlo',
    stack: "Menlo, Monaco, Consolas, 'Courier New', monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'Apple system font',
  },
  {
    id: 'consolas',
    name: 'Consolas',
    stack: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'Windows system font',
  },
  {
    id: 'monaco',
    name: 'Monaco',
    stack: "Monaco, Menlo, Consolas, 'Courier New', monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [400],
    italic: false,
    note: 'Apple system font',
  },
  {
    id: 'courier-new',
    name: 'Courier New',
    stack: "'Courier New', Courier, monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'System font',
  },
  {
    id: 'mono',
    name: 'Monospace',
    stack: "'Cascadia Code', 'Cascadia Mono', Consolas, 'Courier New', monospace",
    category: 'mono',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'Legacy monospace stack',
  },

  // Serif
  serif(
    'source-serif-4',
    'Source Serif 4',
    'Source Serif 4',
    weightsInRange(200, 900),
    true,
    'Claude-style serif alternative (not Anthropic Serif)',
  ),
  serif('lora', 'Lora', 'Lora', weightsInRange(400, 700), true),
  serif('merriweather', 'Merriweather', 'Merriweather', weightsInRange(300, 900), true),
  serif('playfair-display', 'Playfair Display', 'Playfair Display', weightsInRange(400, 900), true),
  serif('dm-serif-display', 'DM Serif Display', 'DM Serif Display', [400], false),
  serif('instrument-serif', 'Instrument Serif', 'Instrument Serif', [400], false),
  serif('newsreader', 'Newsreader', 'Newsreader', weightsInRange(200, 800), true),
  serif('libre-baskerville', 'Libre Baskerville', 'Libre Baskerville', [400, 700], false),
  serif('ibm-plex-serif', 'IBM Plex Serif', 'IBM Plex Serif', [400, 500, 600, 700], false),
  {
    id: 'serif',
    name: 'Georgia Serif',
    stack: "Georgia, 'Times New Roman', serif",
    category: 'serif',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'System font',
  },
  {
    id: 'charter',
    name: 'Charter',
    stack: "'Charter', 'Bitstream Charter', 'Sitka Text', Cambria, Georgia, serif",
    category: 'serif',
    variable: false,
    system: true,
    weights: [400, 700],
    italic: true,
    note: 'System font (macOS, iOS, Windows fallback)',
  },
]

export const THEMES: ThemeDef[] = [
  {
    id: 'codeon',
    name: 'Codeon',
    description: 'The default neutral dark theme.',
    colors: {
      bg: '#181818',
      bgSidebar: '#141414',
      bgElevated: '#202020',
      bgHover: '#252525',
      bgActive: '#2d2d2d',
      bgInset: '#111111',
      border: '#262626',
      borderStrong: '#3a3a3a',
      text: '#ececec',
      textSecondary: '#a3a3a3',
      textMuted: '#757575',
      accent: '#4c8dff',
      accentHover: '#3f80f2',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Deep navy with a cool blue accent.',
    colors: {
      bg: '#0c1220',
      bgSidebar: '#0a0f1b',
      bgElevated: '#141c2e',
      bgHover: '#1b2740',
      bgActive: '#213151',
      bgInset: '#101726',
      border: '#1d2942',
      borderStrong: '#2b3c5e',
      text: '#e8eefc',
      textSecondary: '#a6b4cf',
      textMuted: '#7b89a5',
      accent: '#5b8cff',
      accentHover: '#4779f2',
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm charcoal with an orange accent.',
    colors: {
      bg: '#1c1412',
      bgSidebar: '#16100e',
      bgElevated: '#261b18',
      bgHover: '#31231e',
      bgActive: '#3a2a23',
      bgInset: '#1f1613',
      border: '#34241f',
      borderStrong: '#4c352c',
      text: '#f5ebe6',
      textSecondary: '#c3aba0',
      textMuted: '#937c72',
      accent: '#ff7a45',
      accentHover: '#f2672f',
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    description: 'Dark green with a mint accent.',
    colors: {
      bg: '#101a16',
      bgSidebar: '#0c1512',
      bgElevated: '#16231e',
      bgHover: '#1d2f28',
      bgActive: '#233a31',
      bgInset: '#12201b',
      border: '#22362e',
      borderStrong: '#335246',
      text: '#e7f3ed',
      textSecondary: '#a8c2b5',
      textMuted: '#7b978a',
      accent: '#3ddc97',
      accentHover: '#2bc986',
    },
  },
  {
    id: 'plum',
    name: 'Plum',
    description: 'Dark violet with a soft purple accent.',
    colors: {
      bg: '#17101f',
      bgSidebar: '#120b18',
      bgElevated: '#21172c',
      bgHover: '#2c203a',
      bgActive: '#362846',
      bgInset: '#1b1225',
      border: '#30233f',
      borderStrong: '#47345c',
      text: '#f0e8fa',
      textSecondary: '#beacd2',
      textMuted: '#907ba6',
      accent: '#b47cff',
      accentHover: '#a266f5',
    },
  },
  {
    id: 'oled',
    name: 'OLED Black',
    description: 'True black for bright screens.',
    colors: {
      bg: '#050505',
      bgSidebar: '#000000',
      bgElevated: '#0d0d0d',
      bgHover: '#161616',
      bgActive: '#1e1e1e',
      bgInset: '#0a0a0a',
      border: '#1c1c1c',
      borderStrong: '#303030',
      text: '#f5f5f5',
      textSecondary: '#b3b3b3',
      textMuted: '#808080',
      accent: '#4c8dff',
      accentHover: '#3c7df0',
    },
  },
]

export const BACKGROUNDS: BackgroundDef[] = [
  { id: 'none', name: 'None', css: '' },
  {
    id: 'aurora',
    name: 'Aurora',
    css: 'radial-gradient(900px 520px at 10% 5%, rgba(76, 141, 255, 0.32), transparent 62%), radial-gradient(780px 480px at 92% 8%, rgba(168, 85, 247, 0.28), transparent 60%), radial-gradient(900px 620px at 55% 105%, rgba(34, 197, 94, 0.2), transparent 62%)',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    css: 'radial-gradient(1000px 560px at 20% 0%, rgba(14, 165, 233, 0.3), transparent 62%), radial-gradient(760px 520px at 90% 35%, rgba(45, 212, 191, 0.22), transparent 60%), linear-gradient(160deg, rgba(8, 47, 73, 0.55), rgba(2, 6, 23, 0.15))',
  },
  {
    id: 'ember',
    name: 'Ember',
    css: 'radial-gradient(900px 540px at 12% 10%, rgba(249, 115, 22, 0.28), transparent 62%), radial-gradient(820px 520px at 88% 85%, rgba(239, 68, 68, 0.24), transparent 62%), radial-gradient(700px 420px at 60% 20%, rgba(245, 158, 11, 0.15), transparent 65%)',
  },
  {
    id: 'violet',
    name: 'Violet',
    css: 'radial-gradient(920px 540px at 85% 5%, rgba(192, 132, 252, 0.3), transparent 62%), radial-gradient(760px 520px at 8% 75%, rgba(236, 72, 153, 0.24), transparent 60%), radial-gradient(700px 480px at 45% 100%, rgba(99, 102, 241, 0.22), transparent 62%)',
  },
  {
    id: 'grid',
    name: 'Tech grid',
    css: 'radial-gradient(760px 460px at 80% 0%, rgba(76, 141, 255, 0.24), transparent 62%), linear-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.045) 1px, transparent 1px)',
  },
]

export function getFont(id: string | undefined | null): FontDef {
  return FONTS.find((font) => font.id === id) ?? FONTS[0]!
}

export function weightLabel(weight: number): string {
  return WEIGHT_NAMES[weight] ? `${WEIGHT_NAMES[weight]} (${weight})` : String(weight)
}

export function nearestWeight(font: FontDef, weight: number | undefined | null): number {
  if (typeof weight === 'number' && font.weights.includes(weight)) return weight
  const target = typeof weight === 'number' && Number.isFinite(weight) ? weight : 400
  let best = font.weights[0] ?? 400
  let bestDistance = Math.abs(best - target)
  for (const candidate of font.weights) {
    const distance = Math.abs(candidate - target)
    if (distance < bestDistance || (distance === bestDistance && candidate === 400)) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

function clampNumber(value: unknown, fallback: number, min: number, max: number, decimals = 2): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const clamped = Math.min(max, Math.max(min, num))
  const factor = 10 ** decimals
  return Math.round(clamped * factor) / factor
}

function normalizeRole(
  role: TypographyRole,
  input: any,
  fallback: TypographyRoleSettings,
): TypographyRoleSettings {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const safeFallback = fallback && typeof fallback === 'object' ? fallback : DEFAULT_TYPOGRAPHY[role]
  const font = getFont(typeof raw.font === 'string' ? raw.font : safeFallback.font)
  const range = ROLE_RANGES[role]
  const fallbackSize = typeof safeFallback.size === 'number' ? safeFallback.size : DEFAULT_TYPOGRAPHY[role].size
  const fallbackLineHeight =
    typeof safeFallback.lineHeight === 'number' ? safeFallback.lineHeight : DEFAULT_TYPOGRAPHY[role].lineHeight
  const fallbackSpacing =
    typeof safeFallback.letterSpacing === 'number'
      ? safeFallback.letterSpacing
      : DEFAULT_TYPOGRAPHY[role].letterSpacing
  return {
    font: font.id,
    weight: nearestWeight(font, typeof raw.weight === 'number' ? raw.weight : safeFallback.weight),
    size: clampNumber(raw.size, fallbackSize, range.size[0], range.size[1], 2),
    lineHeight: clampNumber(raw.lineHeight, fallbackLineHeight, range.lineHeight[0], range.lineHeight[1], 2),
    letterSpacing: clampNumber(raw.letterSpacing, fallbackSpacing, range.letterSpacing[0], range.letterSpacing[1], 4),
  }
}

export function normalizeTypography(
  input: Partial<TypographySettings> | null | undefined,
  fallback: TypographySettings = DEFAULT_TYPOGRAPHY,
): TypographySettings {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const out = {} as TypographySettings
  for (const role of TYPOGRAPHY_ROLES) {
    const base = fallback?.[role.id] ?? DEFAULT_TYPOGRAPHY[role.id]
    out[role.id] = normalizeRole(role.id, (source as any)[role.id], base)
  }
  return out
}

export function normalizeAppearance(input: Partial<AppearanceSettings> | null | undefined): AppearanceSettings {
  const source = input && typeof input === 'object' ? input : ({} as Partial<AppearanceSettings>)
  const theme = THEMES.some((item) => item.id === source.theme) ? source.theme! : DEFAULT_APPEARANCE.theme
  const background = BACKGROUNDS.some((item) => item.id === source.background)
    ? source.background!
    : DEFAULT_APPEARANCE.background
  const image =
    typeof source.backgroundImage === 'string' &&
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(source.backgroundImage)
      ? source.backgroundImage
      : null
  const legacyFont = FONTS.some((item) => item.id === source.font) ? source.font! : DEFAULT_TYPOGRAPHY.ui.font
  const legacySize =
    typeof source.fontSize === 'number' && Number.isFinite(source.fontSize)
      ? clampNumber(source.fontSize, 14, 12, 20, 0)
      : DEFAULT_TYPOGRAPHY.ui.size
  const hasTypography =
    source.typography !== undefined &&
    source.typography !== null &&
    typeof source.typography === 'object' &&
    !Array.isArray(source.typography)
  const fallbackTypography: TypographySettings = hasTypography
    ? DEFAULT_TYPOGRAPHY
    : {
        ...DEFAULT_TYPOGRAPHY,
        ui: { ...DEFAULT_TYPOGRAPHY.ui, font: legacyFont, size: legacySize },
        content: { ...DEFAULT_TYPOGRAPHY.content, font: legacyFont, size: legacySize },
        heading: { ...DEFAULT_TYPOGRAPHY.heading, font: legacyFont },
      }
  const typography = normalizeTypography(source.typography, fallbackTypography)
  const rawDim =
    typeof source.backgroundDim === 'number' && Number.isFinite(source.backgroundDim)
      ? source.backgroundDim
      : DEFAULT_APPEARANCE.backgroundDim
  return {
    theme,
    font: typography.ui.font,
    fontSize: Math.min(20, Math.max(12, Math.round(typography.ui.size))),
    background,
    backgroundImage: image,
    backgroundDim: Math.min(85, Math.max(0, Math.round(rawDim))),
    typography,
  }
}

export function resolveBackgroundCss(appearance: AppearanceSettings): string {
  if (appearance.backgroundImage) return `url("${appearance.backgroundImage}")`
  return BACKGROUNDS.find((item) => item.id === appearance.background)?.css ?? ''
}

export function applyAppearance(input: AppearanceSettings): void {
  const appearance = normalizeAppearance(input)
  const root = document.documentElement
  const theme = THEMES.find((item) => item.id === appearance.theme) ?? THEMES[0]!
  const vars: Record<string, string> = {
    '--bg': theme.colors.bg,
    '--bg-sidebar': theme.colors.bgSidebar,
    '--bg-elevated': theme.colors.bgElevated,
    '--bg-hover': theme.colors.bgHover,
    '--bg-active': theme.colors.bgActive,
    '--bg-inset': theme.colors.bgInset,
    '--border': theme.colors.border,
    '--border-strong': theme.colors.borderStrong,
    '--text': theme.colors.text,
    '--text-secondary': theme.colors.textSecondary,
    '--text-muted': theme.colors.textMuted,
    '--accent': theme.colors.accent,
    '--accent-hover': theme.colors.accentHover,
  }
  for (const role of TYPOGRAPHY_ROLES) {
    const settings = appearance.typography[role.id]
    const font = getFont(settings.font)
    vars[`--font-${role.id}`] = font.stack
    vars[`--type-${role.id}-weight`] = String(settings.weight)
    vars[`--type-${role.id}-size`] = `${settings.size}px`
    vars[`--type-${role.id}-line-height`] = String(settings.lineHeight)
    vars[`--type-${role.id}-letter-spacing`] = `${settings.letterSpacing}em`
    vars[`--type-${role.id}-ligatures`] = font.ligatures ? 'common-ligatures contextual' : 'normal'
  }
  vars['--font-sans'] = 'var(--font-ui)'
  vars['--font-mono'] = 'var(--font-code)'
  vars['--app-font-size'] = `${appearance.typography.ui.size}px`
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value)
  const backgroundCss = resolveBackgroundCss(appearance)
  root.style.setProperty('--ui-bg-image', backgroundCss || 'none')
  root.style.setProperty('--ui-bg-dim', String(appearance.backgroundDim / 100))
  root.dataset.uiBackground = backgroundCss ? '1' : '0'
  root.dataset.theme = appearance.theme
  root.style.colorScheme = 'dark'
}
