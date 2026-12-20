import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

import { app, BrowserWindow, dialog, ipcMain, Menu, net, shell } from 'electron'
import {
  checkForUpdate,
  DEFAULT_UPDATE_REPO,
  downloadUpdate,
  extractZip,
  LAUNCHER_NAME,
  launchUpdaterHelper,
  parseRepoSlug,
  verifyStagedUpdate,
} from './updater'

app.setName('Codeon')
if (process.platform === 'win32') app.setAppUserModelId('com.codeon.desktop')
const userDataDir = path.join(app.getPath('appData'), 'Codeon')
app.setPath('userData', userDataDir)

const ENGINE_DATA_DIR = userDataDir
const LOG_DIR = path.join(userDataDir, 'logs')
const ATTACHMENTS_DIR = path.join(ENGINE_DATA_DIR, 'attachments')
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
const PREVIEW_IMAGE_BYTES = 2 * 1024 * 1024
const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.zip': 'application/zip',
}
const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/mp4': '.m4a',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
  'application/zip': '.zip',
}

function attachmentMime(name: string): string {
  return MIME_BY_EXTENSION[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
}

function safeAttachmentName(rawName: unknown, mime: string): string {
  let name = path.basename(typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'attachment')
  name = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120)
  if (!name) name = 'attachment'
  if (!path.extname(name)) {
    const ext = EXTENSION_BY_MIME[mime.toLowerCase()]
    if (ext) name += ext
  }
  return name
}

let mainWindow: BrowserWindow | null = null
let engine: ChildProcessWithoutNullStreams | null = null
let engineStarting: Promise<void> | null = null
let quitting = false
let nextRequestId = 1

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const pending = new Map<number, PendingRequest>()

function logLine(line: string): void {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(path.join(LOG_DIR, 'engine.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    // Logging must never stop the app.
  }
}

function updateLog(line: string): void {
  logLine(`[update] ${line}`)
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(path.join(LOG_DIR, 'updater.log'), `${new Date().toISOString()} ${line}\n`)
  } catch {
    // Logging must never stop the app.
  }
}

function resolveUpdateRepo(): string {
  const fromEnv = process.env.CODEON_UPDATE_REPO?.trim()
  if (fromEnv) return parseRepoSlug(fromEnv) ?? DEFAULT_UPDATE_REPO
  try {
    const pkg = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as {
      codeon?: { updateRepo?: string }
      repository?: string | { url?: string }
    }
    const raw = pkg.codeon?.updateRepo ?? (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url)
    return (raw && parseRepoSlug(raw)) || DEFAULT_UPDATE_REPO
  } catch {
    return DEFAULT_UPDATE_REPO
  }
}

type UpdateWindowState = {
  status: string
  detail: string
  percent: number
}

function updateWindowHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Codeon Update</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: #141414; color: #f2f2f2; font-family: 'Segoe UI', system-ui, sans-serif; overflow: hidden; }
  main { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 12px; padding: 26px 28px; border: 1px solid #2d2d2d; border-radius: 12px; }
  .title { font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
  .status { font-size: 13px; color: #b8b8b8; }
  .detail { font-size: 12px; color: #8f8f8f; }
  .track { height: 6px; overflow: hidden; border-radius: 999px; background: #2a2a2a; }
  .bar { height: 100%; width: 0%; border-radius: 999px; background: linear-gradient(90deg, #ff7a1a, #ffb057); transition: width 160ms ease; }
</style>
</head>
<body>
<main>
  <div class="title">Updating Codeon</div>
  <div class="track"><div class="bar" id="bar"></div></div>
  <div class="status" id="status">Checking for updates…</div>
  <div class="detail" id="detail"></div>
</main>
<script>
  window.__codeonUpdate = function (state) {
    document.getElementById('status').textContent = state.status || '';
    document.getElementById('detail').textContent = state.detail || '';
    document.getElementById('bar').style.width = Math.max(0, Math.min(100, Number(state.percent) || 0)) + '%';
  };
</script>
</body>
</html>`
}

async function createUpdateWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 430,
    height: 172,
    resizable: false,
    frame: false,
    show: false,
    alwaysOnTop: true,
    backgroundColor: '#141414',
    title: 'Codeon Update',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win.show())
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(updateWindowHtml())}`)
  return win
}

function updateWindowState(win: BrowserWindow | null, state: UpdateWindowState): void {
  if (!win || win.isDestroyed()) return
  const payload = JSON.stringify(state).replace(/</g, '\\u003c')
  void win.webContents.executeJavaScript(`window.__codeonUpdate && window.__codeonUpdate(${payload})`).catch(() => undefined)
}

function cleanupUpdateArtifacts(): void {
  try {
    rmSync(path.join(app.getPath('userData'), 'updates'), { recursive: true, force: true })
  } catch {
    // Old update files are not required for startup.
  }
  if (!app.isPackaged) return
  try {
    const installDir = path.dirname(process.execPath)
    const parent = path.dirname(installDir)
    try {
      rmSync(path.join(parent, '.Codeon-update'), { recursive: true, force: true })
    } catch {
      // A leftover staging folder is harmless.
    }
    const prefix = `${path.basename(installDir)}.old-`
    const currentDir = path.resolve(installDir)
    for (const entry of readdirSync(parent)) {
      if (!entry.startsWith(prefix)) continue
      const candidate = path.resolve(parent, entry)
      // A restored fallback can start the app from its backup folder. Keep that folder.
      if (candidate === currentDir) continue
      try {
        rmSync(candidate, { recursive: true, force: true })
      } catch {
        // A previous backup may still be locked; it is safe to keep.
      }
    }
  } catch {
    // Cleanup is best effort.
  }
}

function updaterWorkDir(installDir: string): string | null {
  // Keep downloads and extracted files next to the app so they use the same drive and permissions.
  const preferred = path.join(path.dirname(installDir), '.Codeon-update')
  try {
    mkdirSync(preferred, { recursive: true })
    return preferred
  } catch {
    return null
  }
}

async function runUpdateIfAvailable(): Promise<boolean> {
  if (!app.isPackaged || process.platform !== 'win32') return false
  if (process.env.CODEON_SKIP_UPDATE === '1') {
    updateLog('update check skipped by CODEON_SKIP_UPDATE')
    return false
  }
  const repo = resolveUpdateRepo()
  const currentVersion = app.getVersion()
  let updateWin: BrowserWindow | null = null
  try {
    updateLog(`checking ${repo} (current ${currentVersion})`)
    const update = await checkForUpdate({
      repo,
      currentVersion,
      fetchImpl: (input, init) => net.fetch(input, init),
      timeoutMs: 4500,
    })
    if (!update) {
      updateLog('no update available')
      return false
    }

    const installDir = path.dirname(process.execPath)
    if (!existsSync(path.join(installDir, LAUNCHER_NAME))) {
      updateLog(`launcher not found in ${installDir}; skipping update`)
      return false
    }
    const workDir = updaterWorkDir(installDir)
    if (!workDir) {
      updateLog(`install folder is not writable; skipping update ${update.version}`)
      return false
    }

    updateLog(`update ${update.version} available`)
    updateWin = await createUpdateWindow()
    updateWindowState(updateWin, { status: 'Downloading update', detail: `Codeon ${update.version}`, percent: 0 })

    const updateRoot = path.join(workDir, update.version)
    const zipPath = path.join(updateRoot, update.asset.name)
    const stagedDir = path.join(updateRoot, 'app')
    rmSync(updateRoot, { recursive: true, force: true })
    mkdirSync(updateRoot, { recursive: true })

    let lastPercent = -1
    await downloadUpdate({
      url: update.asset.browser_download_url,
      destPath: zipPath,
      expectedDigest: update.asset.digest,
      checksumUrl: `${update.asset.browser_download_url}.sha256`,
      fetchImpl: (input, init) => net.fetch(input, init),
      onProgress: (received, total) => {
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
        if (percent === lastPercent) return
        lastPercent = percent
        updateWindowState(updateWin, {
          status: 'Downloading update',
          detail: `Codeon ${update.version} · ${percent}%`,
          percent,
        })
      },
    })
    updateLog(`downloaded ${update.asset.name}`)

    updateWindowState(updateWin, { status: 'Installing update', detail: `Codeon ${update.version}`, percent: 100 })
    await extractZip(zipPath, stagedDir)
    await verifyStagedUpdate(stagedDir, update.version)
    updateLog(`update ${update.version} staged`)

    updateWindowState(updateWin, { status: 'Restarting Codeon', detail: `Codeon ${update.version}`, percent: 100 })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const logPath = path.join(LOG_DIR, 'updater.log')
    mkdirSync(LOG_DIR, { recursive: true })
    await launchUpdaterHelper({ installDir, stagedDir, launcherName: LAUNCHER_NAME, logPath })
    updateLog('updater helper started; quitting to install')
    setTimeout(() => app.quit(), 150)
    return true
  } catch (error) {
    updateLog(`update failed: ${error instanceof Error ? error.message : String(error)}`)
    if (updateWin && !updateWin.isDestroyed()) updateWin.destroy()
    return false
  }
}

function launchMainApp(): void {
  buildMenu()
  registerIpc()
  createWindow()
  startEngine().catch((error) => {
    logLine(`[main] initial engine start failed: ${error instanceof Error ? error.message : String(error)}`)
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

function repoRootDir(): string {
  const appPath = app.getAppPath()
  return app.isPackaged ? process.resourcesPath : path.resolve(appPath, '..', '..')
}

function resolveEngineCommand(): { command: string; args: string[]; cwd: string } {
  const repoRoot = repoRootDir()
  const bun = process.env.CODEON_BUN || 'bun'
  const envBin = process.env.CODEON_ENGINE_BIN
  if (envBin && existsSync(envBin)) {
    return { command: envBin, args: [], cwd: repoRoot }
  }

  if (app.isPackaged) {
    const exeName = process.platform === 'win32' ? 'codeon-engine.exe' : 'codeon-engine'
    const packed = path.join(process.resourcesPath, exeName)
    if (existsSync(packed)) {
      return { command: packed, args: [], cwd: repoRoot }
    }
  }

  const bundled = path.join(repoRoot, 'packages', 'codeon-engine-host', 'dist', 'engine.js')
  if (existsSync(bundled)) {
    return { command: bun, args: [bundled], cwd: repoRoot }
  }

  const entry = path.join(repoRoot, 'packages', 'codeon-engine-host', 'src', 'index.ts')
  logLine(`[main] bundled engine missing; using ${bun} ${entry}`)
  return { command: bun, args: [entry], cwd: repoRoot }
}

function engineEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    CODEON_DATA_DIR: process.env.CODEON_DATA_DIR || ENGINE_DATA_DIR,
  }
}

function broadcastEvent(event: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('engine:event', event)
  }
}

function failAllPending(message: string): void {
  for (const [id, request] of pending) {
    clearTimeout(request.timer)
    request.reject(new Error(message))
    pending.delete(id)
  }
}

function onEngineLine(line: string): void {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) return
  let message: any
  try {
    message = JSON.parse(trimmed)
  } catch {
    return
  }
  if (message?.type === 'response' && typeof message.id === 'number') {
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) {
      request.reject(new Error(String(message.error.message ?? 'Engine request failed.')))
    } else {
      request.resolve(message.result ?? null)
    }
    return
  }
  if (message?.type === 'event') {
    broadcastEvent(message)
  }
}

function startEngine(): Promise<void> {
  if (engine && !engine.killed) return Promise.resolve()
  if (engineStarting) return engineStarting

  engineStarting = new Promise<void>((resolve, reject) => {
    const { command, args, cwd } = resolveEngineCommand()
    logLine(`[main] starting engine: ${command} ${args.join(' ')}`)
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawn(command, args, {
        cwd,
        env: engineEnvironment(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      engineStarting = null
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    engine = child
    let settled = false

    const out = readline.createInterface({ input: child.stdout })
    out.on('line', onEngineLine)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) logLine(`[engine] ${line}`)
      }
    })
    child.once('spawn', () => {
      settled = true
      engineStarting = null
      resolve()
    })
    child.once('error', (error) => {
      logLine(`[main] engine spawn error: ${error.message}`)
      if (!settled) {
        settled = true
        engineStarting = null
        reject(error)
      }
      failAllPending(`Codeon engine could not start: ${error.message}`)
    })
    child.once('exit', (code, signal) => {
      logLine(`[main] engine exited code=${code} signal=${signal}`)
      if (engine === child) engine = null
      engineStarting = null
      failAllPending('Codeon engine stopped. Close and reopen Codeon to start it again.')
      broadcastEvent({ type: 'event', event: 'engine.exit', data: { code, signal } })
    })
  })

  return engineStarting
}

function timeoutFor(method: string): number {
  if (method === 'sessions.prompt') return 15 * 60_000
  if (method === 'local.loadModel') return 240_000
  if (method.startsWith('integrations.oauth')) return 60_000
  if (method === 'bootstrap' || method === 'projects.open') return 120_000
  return 90_000
}

async function requestEngine(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  await startEngine()
  const child = engine
  if (!child || child.killed || !child.stdin.writable) {
    throw new Error('Codeon engine is not running.')
  }
  const id = nextRequestId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`The engine did not answer "${method}" in time.`))
    }, timeoutFor(method))
    pending.set(id, { resolve, reject, timer })
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
  })
}

function resolveIcon(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    path.join(process.resourcesPath, 'build', 'icon.png'),
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function sendMenuAction(action: string): void {
  const win = BrowserWindow.getFocusedWindow() ?? mainWindow
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', action)
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin'
  if (!isMac) {
    // Keep the window clean like Codex / DeepSeek. Actions live in Settings.
    Menu.setApplicationMenu(null)
    return
  }
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: 'Codeon',
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Settings…', accelerator: 'Cmd+,', click: () => sendMenuAction('settings') },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Chat', accelerator: 'CmdOrCtrl+N', click: () => sendMenuAction('new-chat') },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: () => sendMenuAction('open-project') },
        { type: 'separator' },
        ...(!isMac
          ? [
              { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => sendMenuAction('settings') },
              { type: 'separator' as const },
            ]
          : []),
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open Data Folder',
          click: () => {
            void shell.openPath(userDataDir)
          },
        },
        {
          label: 'About Codeon',
          click: () => {
            const win = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
            const options = {
              type: 'info' as const,
              title: 'About Codeon',
              message: 'Codeon',
              detail: `Version ${app.getVersion()}\nElectron ${process.versions.electron}\nData folder: ${userDataDir}`,
              buttons: ['OK'],
            }
            if (win) void dialog.showMessageBox(win, options)
            else void dialog.showMessageBox(options)
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  const icon = resolveIcon()
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#141414',
    title: 'Codeon',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  mainWindow.setMenuBarVisibility(false)
  mainWindow.setTitle('Codeon')

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url)
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url)
      }
    } catch {
      // ignore
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('engine:request', async (_event, method: unknown, params: unknown) => {
    if (typeof method !== 'string' || !method.trim()) {
      throw new Error('Invalid engine method.')
    }
    const safeParams =
      params && typeof params === 'object' && !Array.isArray(params)
        ? (params as Record<string, unknown>)
        : {}
    return requestEngine(method, safeParams)
  })

  ipcMain.handle('dialog:pick-folder', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a project folder',
      buttonLabel: 'Open project',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('dialog:pick-model-folder', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a folder for local models',
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('dialog:pick-files', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: 'Attach files',
      buttonLabel: 'Attach',
      properties: ['openFile', 'multiSelections'],
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return []
    return result.filePaths
  })

  ipcMain.handle('attachments.inspect', async (_event, rawPaths: unknown) => {
    const paths = Array.isArray(rawPaths) ? rawPaths.filter((item): item is string => typeof item === 'string') : []
    return paths.flatMap((filePath) => {
      try {
        const info = statSync(filePath)
        const name = path.basename(filePath)
        const mime = attachmentMime(name)
        const previewUrl =
          mime.startsWith('image/') && info.isFile() && info.size > 0 && info.size <= PREVIEW_IMAGE_BYTES
            ? `data:${mime};base64,${readFileSync(filePath).toString('base64')}`
            : undefined
        return [
          {
            path: filePath,
            name,
            mime,
            size: info.size,
            ...(previewUrl ? { previewUrl } : {}),
          },
        ]
      } catch {
        return []
      }
    })
  })

  ipcMain.handle('attachments.save', async (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') throw new Error('Invalid attachment.')
    const input = payload as { name?: unknown; mime?: unknown; bytes?: unknown }
    let bytes: Uint8Array
    if (input.bytes instanceof Uint8Array) bytes = input.bytes
    else if (input.bytes instanceof ArrayBuffer) bytes = new Uint8Array(input.bytes)
    else throw new Error('Invalid attachment data.')
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment is larger than 20 MB: ${typeof input.name === 'string' ? input.name : 'file'}`)
    }
    const declaredMime = typeof input.mime === 'string' ? input.mime.trim().toLowerCase() : ''
    const name = safeAttachmentName(input.name, declaredMime)
    const mime = declaredMime || attachmentMime(name)
    mkdirSync(ATTACHMENTS_DIR, { recursive: true })
    const target = path.join(
      ATTACHMENTS_DIR,
      `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name}`,
    )
    writeFileSync(target, bytes)
    return { path: target, name, mime, size: bytes.byteLength }
  })

  ipcMain.handle('dialog:pick-markdown', async () => {
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a Markdown file',
      buttonLabel: 'Open',
      properties: ['openFile'],
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'txt'] },
        { name: 'All files', extensions: ['*'] },
      ],
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    const file = result.filePaths[0]!
    return { path: file, name: path.basename(file), content: readFileSync(file, 'utf8') }
  })

  ipcMain.handle('open:external', async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string') return false
    try {
      const url = new URL(rawUrl)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
      await shell.openExternal(url.toString())
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('open:path', async (_event, rawPath: unknown) => {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return 'Invalid path.'
    const error = await shell.openPath(rawPath)
    return error || ''
  })

  ipcMain.handle('open:notices', async () => {
    const candidates = [
      path.join(repoRootDir(), 'THIRD_PARTY_NOTICES.md'),
      path.join(app.getAppPath(), 'THIRD_PARTY_NOTICES.md'),
      path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md'),
    ]
    const file = candidates.find((candidate) => existsSync(candidate))
    if (!file) return 'Third-party notices file was not found.'
    const error = await shell.openPath(file)
    return error || ''
  })

  ipcMain.handle('app:quit', () => {
    setTimeout(() => app.quit(), 0)
    return true
  })

  ipcMain.handle('app:info', () => {
    const dataDir = process.env.CODEON_DATA_DIR || ENGINE_DATA_DIR
    return {
      version: app.getVersion(),
      platform: process.platform,
      packaged: app.isPackaged,
      dataDir,
      engineDataDir: path.join(dataDir, 'engine'),
      configDir: path.join(dataDir, 'engine', 'config'),
      logDir: LOG_DIR,
      engineLog: path.join(LOG_DIR, 'engine.log'),
    }
  })
}

app.whenReady().then(async () => {
  cleanupUpdateArtifacts()
  if (await runUpdateIfAvailable()) return
  launchMainApp()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  if (quitting) return
  const child = engine
  if (!child) return
  event.preventDefault()
  quitting = true
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3500))
  const shutdown = requestEngine('shutdown')
    .then(() => undefined)
    .catch(() => undefined)
  void Promise.race([shutdown, timeout]).finally(() => {
    try {
      engine?.kill()
    } catch {
      // ignore
    }
    app.quit()
  })
})

app.on('will-quit', () => {
  try {
    engine?.kill()
  } catch {
    // ignore
  }
})
