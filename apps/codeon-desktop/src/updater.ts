import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, promises as fs, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const DEFAULT_UPDATE_REPO = 'yeyeyebo7-maker/Codeon'
export const LAUNCHER_NAME = 'Codeon.exe'

export type UpdateAsset = {
  name: string
  browser_download_url: string
  size?: number
  digest?: string | null
}

export type GitHubRelease = {
  tag_name?: string
  name?: string
  html_url?: string
  draft?: boolean
  prerelease?: boolean
  assets?: UpdateAsset[]
}

export type UpdateInfo = {
  version: string
  release: GitHubRelease
  asset: UpdateAsset
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

type ParsedVersion = {
  core: [number, number, number, number]
  prerelease: string[] | null
}

export function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '').replace(/\+.*$/, '')
}

function parseVersion(value: string): ParsedVersion | null {
  const normalized = normalizeVersion(value)
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(normalized)
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0), Number(match[4] ?? 0)],
    prerelease: match[5] ? match[5].split('.') : null,
  }
}

/** Compares two version strings. Returns 1 when a is newer, -1 when b is newer, 0 when equal. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left && !right) return 0
  if (!left) return -1
  if (!right) return 1
  for (let index = 0; index < 4; index += 1) {
    const difference = left.core[index]! - right.core[index]!
    if (difference !== 0) return difference > 0 ? 1 : -1
  }
  if (!left.prerelease && !right.prerelease) return 0
  if (!left.prerelease) return 1
  if (!right.prerelease) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const leftPart = left.prerelease[index]
    const rightPart = right.prerelease[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart === rightPart) continue
    const leftNumber = /^\d+$/.test(leftPart)
    const rightNumber = /^\d+$/.test(rightPart)
    if (leftNumber && rightNumber) return Number(leftPart) > Number(rightPart) ? 1 : -1
    if (leftNumber) return -1
    if (rightNumber) return 1
    return leftPart > rightPart ? 1 : -1
  }
  return 0
}

export function parseRepoSlug(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) return trimmed
  const match = /github\.com[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i.exec(trimmed)
  if (!match) return null
  return `${match[1]}/${match[2]!.replace(/\.git$/i, '')}`
}

export function updateAssetName(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  return `Codeon-${platform}-${arch}.zip`
}

export function selectUpdateAsset(
  release: GitHubRelease,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): UpdateAsset | undefined {
  const expected = updateAssetName(platform, arch).toLowerCase()
  return (release.assets ?? []).find((asset) => asset.name?.toLowerCase() === expected)
}

export async function checkForUpdate(options: {
  repo: string
  currentVersion: string
  fetchImpl: FetchLike
  platform?: NodeJS.Platform
  arch?: string
  timeoutMs?: number
}): Promise<UpdateInfo | null> {
  const repo = parseRepoSlug(options.repo)
  if (!repo) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000)
  try {
    const response = await options.fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Codeon-Updater',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) return null
    const release = (await response.json()) as GitHubRelease
    if (!release || release.draft || release.prerelease) return null
    const latest = normalizeVersion(String(release.tag_name ?? release.name ?? ''))
    if (!parseVersion(latest) || compareVersions(latest, options.currentVersion) <= 0) return null
    const asset = selectUpdateAsset(release, options.platform ?? process.platform, options.arch ?? process.arch)
    if (!asset) return null
    return { version: latest, release, asset }
  } finally {
    clearTimeout(timer)
  }
}

function normalizeDigest(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim().toLowerCase()
  const prefixed = /^sha256:([0-9a-f]{64})$/.exec(trimmed)
  if (prefixed) return prefixed[1]!
  const bare = /^([0-9a-f]{64})(?:\s|$)/.exec(trimmed)
  return bare ? bare[1]! : null
}

async function resolveExpectedDigest(
  digest: string | null | undefined,
  checksumUrl: string | undefined,
  fetchImpl: FetchLike,
): Promise<string | null> {
  const direct = normalizeDigest(digest)
  if (direct) return direct
  if (!checksumUrl) return null
  try {
    const response = await fetchImpl(checksumUrl, {
      headers: { 'User-Agent': 'Codeon-Updater' },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    return normalizeDigest(await response.text())
  } catch {
    return null
  }
}

export async function downloadUpdate(options: {
  url: string
  destPath: string
  expectedDigest?: string | null
  checksumUrl?: string
  fetchImpl: FetchLike
  onProgress?: (received: number, total: number) => void
  timeoutMs?: number
}): Promise<{ sha256: string; bytes: number }> {
  await fs.mkdir(path.dirname(options.destPath), { recursive: true })
  const response = await options.fetchImpl(options.url, {
    headers: { 'User-Agent': 'Codeon-Updater' },
    redirect: 'follow',
    signal: AbortSignal.timeout(options.timeoutMs ?? 10 * 60_000),
  })
  if (!response.ok) throw new Error(`Update download failed (HTTP ${response.status}).`)
  if (!response.body) throw new Error('Update download returned an empty body.')

  const total = Number(response.headers.get('content-length') ?? 0) || 0
  const hash = createHash('sha256')
  let received = 0
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      const buffer = Buffer.from(chunk)
      received += buffer.length
      hash.update(buffer)
      options.onProgress?.(received, total)
      callback(null, buffer)
    },
  })

  await pipeline(
    Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream),
    meter,
    createWriteStream(options.destPath),
  )

  const sha256 = hash.digest('hex')
  const expected = await resolveExpectedDigest(options.expectedDigest, options.checksumUrl, options.fetchImpl)
  if (expected && expected !== sha256) {
    rmSync(options.destPath, { force: true })
    throw new Error('The downloaded update failed its checksum check.')
  }
  return { sha256, bytes: received }
}

function runProcess(
  command: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; windowsHide?: boolean },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options?.env ?? process.env,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: options?.windowsHide ?? true,
    })
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${path.basename(command)} failed (${code ?? 'unknown'}): ${stderr.trim().slice(0, 500)}`))
    })
  })
}

export async function extractZip(zipPath: string, destDir: string): Promise<void> {
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(destDir, { recursive: true })
  if (process.platform === 'win32') {
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    try {
      await runProcess(tar, ['-xf', zipPath, '-C', destDir])
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT' && !String(error).includes('ENOENT')) throw error
    }
    await runProcess(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:CODEON_ZIP_PATH -DestinationPath $env:CODEON_ZIP_DEST -Force",
      ],
      { env: { ...process.env, CODEON_ZIP_PATH: zipPath, CODEON_ZIP_DEST: destDir } },
    )
    return
  }
  await runProcess('unzip', ['-q', '-o', zipPath, '-d', destDir], { windowsHide: true })
}

export async function verifyStagedUpdate(stagedDir: string, expectedVersion: string): Promise<void> {
  const launcher = path.join(stagedDir, LAUNCHER_NAME)
  const packagePath = path.join(stagedDir, 'resources', 'app', 'package.json')
  const requiredFiles = [
    launcher,
    path.join(stagedDir, 'resources', 'codeon-engine.exe'),
    packagePath,
    path.join(stagedDir, 'resources', 'app', 'dist-electron', 'main.cjs'),
    path.join(stagedDir, 'resources', 'app', 'dist-electron', 'preload.cjs'),
    path.join(stagedDir, 'resources', 'app', 'dist', 'renderer', 'index.html'),
  ]
  for (const required of requiredFiles) {
    if (!existsSync(required)) {
      throw new Error(`The downloaded update is missing ${path.relative(stagedDir, required)}.`)
    }
  }
  try {
    const metadata = JSON.parse(await fs.readFile(packagePath, 'utf8')) as { version?: string }
    if (!metadata.version || compareVersions(metadata.version, expectedVersion) !== 0) {
      throw new Error('The downloaded update has a different version than the release.')
    }
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('The downloaded update has an invalid package.json.')
    throw error
  }
}

export function buildUpdaterScript(): string {
  return String.raw`param(
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$StagedDir,
  [Parameter(Mandatory = $true)][string]$Launcher,
  [string]$LogPath = '',
  [switch]$SkipLaunch
)

$ErrorActionPreference = 'Stop'

# Do not hold the install folder open while this helper renames it.
try { Set-Location -LiteralPath ([System.IO.Path]::GetTempPath()) } catch {}

function Write-UpdateLog([string]$Message) {
  if (-not $LogPath) { return }
  try {
    $line = '{0} {1}' -f (Get-Date).ToString('o'), $Message
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8
  } catch {}
}

function Restore-OldInstall([string]$CurrentDir, [string]$BackupDir, [string]$LauncherPath) {
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    try {
      if (Test-Path -LiteralPath $CurrentDir) {
        Remove-Item -LiteralPath $CurrentDir -Recurse -Force -ErrorAction Stop
      }
      if (-not (Test-Path -LiteralPath $BackupDir)) { return (Test-Path -LiteralPath $LauncherPath) }
      Move-Item -LiteralPath $BackupDir -Destination $CurrentDir -Force -ErrorAction Stop
      if (Test-Path -LiteralPath $LauncherPath) { return $true }
    } catch {
      Start-Sleep -Milliseconds 300
    }
  }
  Write-UpdateLog 'could not move the backup back; trying a copy restore'
  try {
    if (-not (Test-Path -LiteralPath $CurrentDir)) {
      New-Item -ItemType Directory -Path $CurrentDir -Force | Out-Null
    }
    if (Test-Path -LiteralPath $BackupDir) {
      Get-ChildItem -LiteralPath $BackupDir -Force -ErrorAction Stop | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $CurrentDir -Recurse -Force -ErrorAction Stop
      }
    }
    return (Test-Path -LiteralPath $LauncherPath)
  } catch {
    Write-UpdateLog "restore copy failed: $($_.Exception.Message)"
    return $false
  }
}

$install = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$staged = [System.IO.Path]::GetFullPath($StagedDir).TrimEnd('\')
$parent = Split-Path -Parent $install
$name = Split-Path -Leaf $install
$backup = Join-Path $parent ($name + '.old-' + (Get-Date -Format 'yyyyMMddHHmmss'))
$target = Join-Path $install $Launcher
$finished = $false

try {
  Write-UpdateLog "waiting for Codeon process $ParentPid to exit"
  for ($i = 0; $i -lt 200; $i++) {
    if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 150
  }
  Start-Sleep -Milliseconds 700
  Write-UpdateLog "installing update from $staged to $install"

  $moved = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    try {
      if (Test-Path -LiteralPath $install) {
        if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue }
        Move-Item -LiteralPath $install -Destination $backup -Force -ErrorAction Stop
      }
      $moved = $true
      break
    } catch {
      Write-UpdateLog "move old install failed (attempt $attempt): $($_.Exception.Message)"
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $moved) { throw 'Could not move the current Codeon folder.' }

  try {
    New-Item -ItemType Directory -Path $install -Force | Out-Null
    Get-ChildItem -LiteralPath $staged -Force -ErrorAction Stop | ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination $install -Recurse -Force -ErrorAction Stop
    }
    if (-not (Test-Path -LiteralPath $target)) { throw 'Updated Codeon.exe is missing.' }
    Write-UpdateLog 'update copied'
    $finished = $true
  } catch {
    Write-UpdateLog "copy failed: $($_.Exception.Message)"
    if (Restore-OldInstall -CurrentDir $install -BackupDir $backup -LauncherPath $target) {
      Write-UpdateLog 'old version restored'
    } else {
      Write-UpdateLog "restore failed; backup kept at $backup"
    }
  }
} catch {
  Write-UpdateLog "update failed: $($_.Exception.Message)"
}

try {
  if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Recurse -Force -ErrorAction SilentlyContinue }
} catch {}
if ($finished) {
  try {
    if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue }
  } catch {}
}
$launchTarget = $target
$launchDir = $install
if (-not (Test-Path -LiteralPath $launchTarget)) {
  $backupTarget = Join-Path $backup $Launcher
  if (Test-Path -LiteralPath $backupTarget) {
    $launchTarget = $backupTarget
    $launchDir = $backup
    Write-UpdateLog "using backup launcher at $launchTarget"
  }
}
if (Test-Path -LiteralPath $launchTarget) {
  if (-not $SkipLaunch) {
    Write-UpdateLog "starting $launchTarget"
    Start-Process -FilePath $launchTarget -WorkingDirectory $launchDir
  }
} else {
  Write-UpdateLog 'Codeon.exe not found after update'
}
`
}

export type LaunchUpdaterOptions = {
  installDir: string
  stagedDir: string
  launcherName?: string
  logPath?: string
  tempDir?: string
  parentPid?: number
  skipLaunch?: boolean
}

function quoteProcessArgument(value: string): string {
  if (!/[\s"]/.test(value)) return value
  // Windows paths cannot contain quotes; escape trailing backslashes before the closing quote.
  return `"${value.replace(/(\\+)$/, '$1$1')}"`
}

function quotePowerShellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export async function launchUpdaterHelper(options: LaunchUpdaterOptions): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Automatic updates are supported on Windows only.')
  const tempDir = options.tempDir ?? path.join(os.tmpdir(), 'codeon-updater')
  mkdirSync(tempDir, { recursive: true })
  const stamp = `${options.parentPid ?? process.pid}-${Date.now()}`
  const scriptPath = path.join(tempDir, `apply-${stamp}.ps1`)
  // Windows PowerShell 5.1 reads a script without a BOM as ANSI, which breaks non-ASCII paths.
  writeFileSync(scriptPath, `\uFEFF${buildUpdaterScript()}`, 'utf8')
  const launcher = options.launcherName ?? LAUNCHER_NAME
  const helperArgs = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-File',
    quoteProcessArgument(scriptPath),
    '-ParentPid',
    String(options.parentPid ?? process.pid),
    '-InstallDir',
    quoteProcessArgument(options.installDir),
    '-StagedDir',
    quoteProcessArgument(options.stagedDir),
    '-Launcher',
    quoteProcessArgument(launcher),
    ...(options.logPath ? ['-LogPath', quoteProcessArgument(options.logPath)] : []),
    ...(options.skipLaunch ? ['-SkipLaunch'] : []),
  ].join(' ')
  // A PowerShell started with DETACHED_PROCESS exits at once on Windows. A short
  // bootstrap that uses Start-Process keeps the real helper independent of Codeon.
  const bootstrapPath = path.join(tempDir, `launch-${stamp}.ps1`)
  writeFileSync(
    bootstrapPath,
    [
      `\uFEFF$ErrorActionPreference = 'Stop'`,
      "$helperArgs = @'",
      helperArgs,
      "'@",
      `Start-Process -FilePath 'powershell.exe' -ArgumentList $helperArgs -WindowStyle Hidden -WorkingDirectory ${quotePowerShellLiteral(tempDir)}`,
      '',
    ].join('\r\n'),
    'utf8',
  )
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', bootstrapPath],
      { cwd: tempDir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
    )
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(new Error('Timed out while starting the update helper.'))
    }, 15_000)
    child.once('error', (error) => finish(error))
    child.once('exit', (code) => {
      if (code === 0) finish()
      else finish(new Error(`Could not start the update helper (code ${code ?? 'unknown'}): ${stderr.trim().slice(0, 500)}`))
    })
  })
  return scriptPath
}
