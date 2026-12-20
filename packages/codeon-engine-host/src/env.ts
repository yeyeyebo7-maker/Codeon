import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type EnginePaths = {
  dataDir: string
  engineDir: string
  configDir: string
  dbPath: string
  workspaceDir: string
  settingsPath: string
  xdgData: string
  xdgConfig: string
  xdgState: string
  xdgCache: string
}

const CUSTOM_COMPAT_PROVIDER_PACKAGE = '@codeon/ai/providers/openai-compatible'
const LEGACY_HOSTED_PROVIDERS = new Set([['open', 'code'].join(''), `${['open', 'code'].join('')}-go`])
let startupNotice: string | undefined

export function takeStartupNotice(): string | undefined {
  const notice = startupNotice
  startupNotice = undefined
  return notice
}

function defaultDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'Codeon')
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'Codeon')
}

function findPtyBinary(): string | undefined {
  const preferred = process.env.CODEON_PTY_BIN
  if (preferred && existsSync(preferred)) return preferred

  const packagedExe = process.platform === 'win32' ? 'codeon-pty.exe' : 'codeon-pty'
  const packaged = path.join(path.dirname(process.execPath), 'bin', packagedExe)
  if (existsSync(packaged)) return packaged

  const roots = [
    process.cwd(),
    path.resolve(process.cwd(), '..', '..'),
    path.resolve(process.cwd(), '..', '..', '..'),
  ]
  for (const root of roots) {
    for (const candidate of [
      path.join(root, 'packages', 'pty', 'bin', packagedExe),
      path.join(root, 'node_modules', '@codeon', 'pty', 'bin', packagedExe),
    ]) {
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

export function migrateConfig(parsed: Record<string, unknown>): { changed: boolean; removedHosted: boolean } {
  let changed = false
  let removedHosted = false
  const providers = parsed.providers
  if (providers && typeof providers === 'object' && !Array.isArray(providers)) {
    const records = providers as Record<string, unknown>
    for (const legacy of LEGACY_HOSTED_PROVIDERS) {
      if (legacy in records) {
        delete records[legacy]
        changed = true
        removedHosted = true
      }
    }
    for (const entry of Object.values(records)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const provider = entry as Record<string, unknown>
      if (typeof provider.package === 'string') {
        const match = provider.package.match(/^@[^/]+\/(.+)$/)
        if (match && (match[1] === 'ai/providers/openai-compatible' || match[1].startsWith('ai/providers/'))) {
          const next = `@codeon/${match[1]}`
          if (provider.package !== next) {
            provider.package = next
            changed = true
          }
        }
      }
      if (typeof provider.package === 'string' && provider.package.endsWith('/ai/providers/openai-compatible')) {
        if (provider.package !== CUSTOM_COMPAT_PROVIDER_PACKAGE) {
          provider.package = CUSTOM_COMPAT_PROVIDER_PACKAGE
          changed = true
        }
      }
    }
  }
  const websearch = parsed.websearch
  if (websearch && typeof websearch === 'object' && !Array.isArray(websearch)) {
    const config = websearch as Record<string, unknown>
    if (config.provider === 'random') {
      config.provider = 'auto'
      changed = true
    }
  }
  return { changed, removedHosted }
}

export function migrateSettings(parsed: Record<string, unknown>): { changed: boolean; removedHosted: boolean } {
  const selected = parsed.selectedModel
  if (!selected || typeof selected !== 'object' || Array.isArray(selected)) return { changed: false, removedHosted: false }
  const providerID = (selected as Record<string, unknown>).providerID
  if (typeof providerID !== 'string' || !LEGACY_HOSTED_PROVIDERS.has(providerID)) return { changed: false, removedHosted: false }
  parsed.selectedModel = null
  return { changed: true, removedHosted: true }
}

export function resolvePaths(): EnginePaths {
  const dataDir = path.resolve(process.env.CODEON_DATA_DIR?.trim() || defaultDataDir())
  const engineDir = path.join(dataDir, 'engine')
  const xdgRoot = path.join(engineDir, 'xdg')
  return {
    dataDir,
    engineDir,
    configDir: path.join(engineDir, 'config'),
    dbPath: path.join(engineDir, 'codeon.db'),
    workspaceDir: path.join(engineDir, 'workspace'),
    settingsPath: path.join(dataDir, 'settings.json'),
    xdgData: path.join(xdgRoot, 'data'),
    xdgConfig: path.join(xdgRoot, 'config'),
    xdgState: path.join(xdgRoot, 'state'),
    xdgCache: path.join(xdgRoot, 'cache'),
  }
}

/**
 * Point Codeon at Codeon's own data, config, state, and cache folders.
 * This must run before @codeon/sdk is imported: Codeon reads XDG paths at module load.
 */
export function applyEngineEnv(): EnginePaths {
  const paths = resolvePaths()

  for (const dir of [
    paths.dataDir,
    paths.engineDir,
    paths.configDir,
    paths.workspaceDir,
    paths.xdgData,
    paths.xdgConfig,
    paths.xdgState,
    paths.xdgCache,
  ]) {
    mkdirSync(dir, { recursive: true })
  }

  process.env.XDG_DATA_HOME = paths.xdgData
  process.env.XDG_CONFIG_HOME = paths.xdgConfig
  process.env.XDG_STATE_HOME = paths.xdgState
  process.env.XDG_CACHE_HOME = paths.xdgCache
  process.env.CODEON_CONFIG_DIR = paths.configDir
  process.env.CODEON_DB = paths.dbPath

  const ptyBin = findPtyBinary()
  if (ptyBin) process.env.CODEON_PTY_BIN = ptyBin

  startupNotice = undefined
  const configFile = path.join(paths.configDir, 'codeon.json')
  if (!existsSync(configFile)) {
    const initial: Record<string, unknown> = { update: 'disable', share: 'disabled' }
    writeFileSync(configFile, `${JSON.stringify(initial, null, 2)}\n`, 'utf8')
  } else {
    try {
      const parsed = JSON.parse(readFileSync(configFile, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result = migrateConfig(parsed as Record<string, unknown>)
        if (result.changed) writeFileSync(configFile, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
        if (result.removedHosted) startupNotice = 'The old hosted provider was removed. Pick a model in Settings.'
      }
    } catch {
      // Keep the file untouched when it cannot be parsed.
    }
  }

  if (existsSync(paths.settingsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(paths.settingsPath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result = migrateSettings(parsed as Record<string, unknown>)
        if (result.changed) writeFileSync(paths.settingsPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
        if (result.removedHosted) startupNotice = 'The old hosted provider was removed. Pick a model in Settings.'
      }
    } catch {
      // Keep the file untouched when it cannot be parsed.
    }
  }

  return paths
}
