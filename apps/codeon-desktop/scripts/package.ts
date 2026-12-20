#!/usr/bin/env bun
import {
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rcedit } from 'rcedit'

class PackagingError extends Error {}

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(appDir, '..', '..')
const releaseOverride = process.env.CODEON_RELEASE_DIR?.trim()

function releaseOutDir(): string {
  return releaseOverride ? path.resolve(releaseOverride) : path.join(repoRoot, 'release', 'Codeon')
}

function stagingDirFor(outDir: string): string {
  return `${outDir}.staging`
}

function copyLegal(destDir: string): void {
  mkdirSync(destDir, { recursive: true })
  copyFileSync(path.join(repoRoot, 'THIRD_PARTY_NOTICES.md'), path.join(destDir, 'THIRD_PARTY_NOTICES.md'))
  copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(destDir, 'LICENSE'))
}

function assertLauncherUnlocked(launcher: string): void {
  if (!existsSync(launcher)) return
  let fd: number | undefined
  try {
    fd = openSync(launcher, 'r+')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      throw new PackagingError('Codeon is running. Close Codeon before running the build.')
    }
    throw error
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

async function main(): Promise<void> {
  if (process.platform !== 'win32') {
    throw new PackagingError('Packaging currently supports Windows only')
  }

  const electronDist = path.join(appDir, 'node_modules', 'electron', 'dist')
  const engineExe = path.join(repoRoot, 'packages', 'codeon-engine-host', 'dist', 'codeon-engine.exe')
  const rendererDir = path.join(appDir, 'dist', 'renderer')
  const mainDir = path.join(appDir, 'dist-electron')
  const iconIco = path.join(appDir, 'build', 'icon.ico')
  const outDir = releaseOutDir()
  const stagingDir = stagingDirFor(outDir)

  for (const required of [
    electronDist,
    engineExe,
    path.join(rendererDir, 'index.html'),
    path.join(mainDir, 'main.cjs'),
    path.join(mainDir, 'preload.cjs'),
    iconIco,
  ]) {
    if (!existsSync(required)) {
      throw new PackagingError(
        `Missing build input: ${path.relative(repoRoot, required)}. Run the engine and desktop builds first.`,
      )
    }
  }

  // Fail before touching the release folder if the current app is still open.
  assertLauncherUnlocked(path.join(outDir, 'Codeon.exe'))

  console.log('[codeon] preparing release folder')
  rmSync(stagingDir, { recursive: true, force: true })
  const resourcesDir = path.join(stagingDir, 'resources')
  const packagedApp = path.join(resourcesDir, 'app')
  mkdirSync(packagedApp, { recursive: true })

  // Start from Electron's runtime folder, then rename the launcher.
  cpSync(electronDist, stagingDir, { recursive: true })
  const stagedLauncher = path.join(stagingDir, 'Codeon.exe')
  renameSync(path.join(stagingDir, 'electron.exe'), stagedLauncher)
  rmSync(path.join(resourcesDir, 'default_app.asar'), { force: true })

  // Packaged desktop app: main process, preload, renderer, and icons.
  cpSync(mainDir, path.join(packagedApp, 'dist-electron'), { recursive: true })
  cpSync(rendererDir, path.join(packagedApp, 'dist', 'renderer'), { recursive: true })
  cpSync(path.join(appDir, 'build'), path.join(packagedApp, 'build'), { recursive: true })
  copyLegal(packagedApp)

  const appPackage = JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf8')) as { version: string }
  const buildVersion = process.env.CODEON_VERSION?.trim() || appPackage.version
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(buildVersion)) {
    throw new PackagingError(`Invalid Codeon version: ${buildVersion}`)
  }
  const updateRepo = (process.env.CODEON_UPDATE_REPO?.trim() || 'yeyeyebo7-maker/Codeon').replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '')
  writeFileSync(
    path.join(packagedApp, 'package.json'),
    `${JSON.stringify(
      {
        name: 'codeon',
        productName: 'Codeon',
        version: buildVersion,
        description: 'Codeon desktop coding agent',
        private: true,
        main: 'dist-electron/main.cjs',
        license: 'MIT',
        repository: { type: 'git', url: `https://github.com/${updateRepo}` },
        codeon: { updateRepo },
      },
      null,
      2,
    )}\n`,
    'utf8',
  )

  // Engine runtime and the PTY helper that the engine looks up at startup.
  copyFileSync(engineExe, path.join(resourcesDir, 'codeon-engine.exe'))
  copyLegal(resourcesDir)

  const ptyCandidates = [path.join(repoRoot, 'packages', 'pty', 'bin', 'codeon-pty.exe')]
  const bunStore = path.join(repoRoot, 'node_modules', '.bun')
  const ptyEntry = existsSync(bunStore)
    ? readdirSync(bunStore).find((entry) => entry.startsWith('@codeon+pty-win32-x64@'))
    : undefined
  if (ptyEntry) {
    ptyCandidates.push(
      path.join(bunStore, ptyEntry, 'node_modules', '@codeon', 'pty-win32-x64', 'bin', 'codeon-pty.exe'),
    )
  }
  const ptyBinary = ptyCandidates.find((candidate) => existsSync(candidate))
  if (ptyBinary) {
    const binDir = path.join(resourcesDir, 'bin')
    mkdirSync(binDir, { recursive: true })
    copyFileSync(ptyBinary, path.join(binDir, 'codeon-pty.exe'))
  } else {
    console.warn('[codeon] PTY helper executable was not found; terminal tools may be limited')
  }

  // Set the launcher icon and Windows file details.
  console.log('[codeon] setting Codeon.exe icon and version information')
  await rcedit(stagedLauncher, {
    icon: iconIco,
    'file-version': buildVersion,
    'product-version': buildVersion,
    'requested-execution-level': 'asInvoker',
    'version-string': {
      CompanyName: 'Codeon',
      FileDescription: 'Codeon',
      InternalFilename: 'Codeon',
      OriginalFilename: 'Codeon.exe',
      ProductName: 'Codeon',
      LegalCopyright: 'Codeon',
    },
  })

  copyLegal(stagingDir)

  // Replace the old release only after the new one is complete.
  rmSync(outDir, { recursive: true, force: true })
  renameSync(stagingDir, outDir)

  const launcher = path.join(outDir, 'Codeon.exe')
  console.log(`[codeon] packaged -> ${path.relative(repoRoot, launcher)}`)
}

try {
  await main()
} catch (error) {
  rmSync(stagingDirFor(releaseOutDir()), { recursive: true, force: true })
  console.error(`[codeon] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
