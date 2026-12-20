import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  buildUpdaterScript,
  checkForUpdate,
  compareVersions,
  downloadUpdate,
  launchUpdaterHelper,
  parseRepoSlug,
  verifyStagedUpdate,
  type FetchLike,
  type GitHubRelease,
} from '../src/updater'

describe('updater version helpers', () => {
  test('compares semantic versions', () => {
    expect(compareVersions('0.1.2', '0.1.1')).toBe(1)
    expect(compareVersions('v0.1.2', '0.1.2')).toBe(0)
    expect(compareVersions('0.1.10', '0.1.9')).toBe(1)
    expect(compareVersions('0.2.0', '0.1.99')).toBe(1)
    expect(compareVersions('0.1.0', '0.1.0-beta.1')).toBe(1)
    expect(compareVersions('0.1.0-beta.2', '0.1.0-beta.1')).toBe(1)
    expect(compareVersions('1.0.0+build.4', '1.0.0')).toBe(0)
  })

  test('parses repository names and URLs', () => {
    expect(parseRepoSlug('owner/Codeon')).toBe('owner/Codeon')
    expect(parseRepoSlug('https://github.com/owner/Codeon.git')).toBe('owner/Codeon')
    expect(parseRepoSlug('git@github.com:owner/Codeon.git')).toBe('owner/Codeon')
    expect(parseRepoSlug('not a repo')).toBeNull()
  })
})

describe('checkForUpdate', () => {
  const release = (version: string, assets = [{ name: 'Codeon-win32-x64.zip', browser_download_url: 'https://example.test/app.zip' }]): GitHubRelease => ({
    tag_name: `v${version}`,
    assets,
  })

  function jsonFetch(body: unknown, status = 200): FetchLike {
    return async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }

  test('returns the newer release asset for this platform', async () => {
    const result = await checkForUpdate({
      repo: 'owner/Codeon',
      currentVersion: '0.1.2',
      fetchImpl: jsonFetch(release('0.1.3')),
      platform: 'win32',
      arch: 'x64',
    })
    expect(result?.version).toBe('0.1.3')
    expect(result?.asset.name).toBe('Codeon-win32-x64.zip')
  })

  test('returns null when the current version is latest or equal', async () => {
    const same = await checkForUpdate({
      repo: 'owner/Codeon',
      currentVersion: '0.1.3',
      fetchImpl: jsonFetch(release('0.1.3')),
      platform: 'win32',
      arch: 'x64',
    })
    expect(same).toBeNull()
    const missing = await checkForUpdate({
      repo: 'owner/Codeon',
      currentVersion: '0.1.4',
      fetchImpl: jsonFetch({ message: 'Not Found' }, 404),
      platform: 'win32',
      arch: 'x64',
    })
    expect(missing).toBeNull()
  })

  test('ignores releases without a matching zip asset', async () => {
    const result = await checkForUpdate({
      repo: 'owner/Codeon',
      currentVersion: '0.1.0',
      fetchImpl: jsonFetch(release('0.2.0', [{ name: 'Codeon-linux-x64.zip', browser_download_url: 'https://example.test/linux.zip' }])),
      platform: 'win32',
      arch: 'x64',
    })
    expect(result).toBeNull()
  })
})

describe('downloadUpdate', () => {
  test('writes the asset and verifies the digest', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'codeon-download-'))
    const dest = path.join(dir, 'update.zip')
    const content = Buffer.from('fake update archive')
    const digest = createHash('sha256').update(content).digest('hex')
    const fetchImpl: FetchLike = async () =>
      new Response(content, { status: 200, headers: { 'content-length': String(content.length) } })
    try {
      const progress: number[] = []
      const result = await downloadUpdate({
        url: 'https://example.test/Codeon-win32-x64.zip',
        destPath: dest,
        expectedDigest: `sha256:${digest}`,
        fetchImpl,
        onProgress: (received) => progress.push(received),
      })
      expect(result.sha256).toBe(digest)
      expect(readFileSync(dest)).toEqual(content)
      expect(progress.at(-1)).toBe(content.length)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('rejects a bad checksum and removes the file', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'codeon-download-'))
    const dest = path.join(dir, 'update.zip')
    const fetchImpl: FetchLike = async () => new Response('wrong bytes', { status: 200 })
    try {
      await expect(
        downloadUpdate({
          url: 'https://example.test/Codeon-win32-x64.zip',
          destPath: dest,
          expectedDigest: `sha256:${'0'.repeat(64)}`,
          fetchImpl,
        }),
      ).rejects.toThrow('checksum')
      expect(existsSync(dest)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('verifyStagedUpdate', () => {
  function writeStagedApp(dir: string, version = '0.1.9'): void {
    writeFileSync(path.join(dir, 'Codeon.exe'), 'launcher')
    mkdirSync(path.join(dir, 'resources', 'app', 'dist-electron'), { recursive: true })
    mkdirSync(path.join(dir, 'resources', 'app', 'dist', 'renderer'), { recursive: true })
    writeFileSync(path.join(dir, 'resources', 'codeon-engine.exe'), 'engine')
    writeFileSync(path.join(dir, 'resources', 'app', 'dist-electron', 'main.cjs'), 'main')
    writeFileSync(path.join(dir, 'resources', 'app', 'dist-electron', 'preload.cjs'), 'preload')
    writeFileSync(path.join(dir, 'resources', 'app', 'dist', 'renderer', 'index.html'), 'html')
    writeFileSync(path.join(dir, 'resources', 'app', 'package.json'), JSON.stringify({ version }))
  }

  test('checks the launcher, engine, app files, and version', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'codeon-staged-'))
    try {
      writeStagedApp(dir)
      await expect(verifyStagedUpdate(dir, '0.1.9')).resolves.toBeUndefined()
      await expect(verifyStagedUpdate(dir, '0.1.10')).rejects.toThrow('different version')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('rejects an update without the renderer bundle', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'codeon-staged-'))
    try {
      writeStagedApp(dir)
      rmSync(path.join(dir, 'resources', 'app', 'dist', 'renderer', 'index.html'))
      await expect(verifyStagedUpdate(dir, '0.1.9')).rejects.toThrow('dist/renderer/index.html'.replace(/\//g, path.sep))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

async function waitFor(check: () => boolean, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Timed out waiting for the update helper.')
}

describe('updater PowerShell helper', () => {
  test('swaps only the install folder when the app starts from the install folder', async () => {
    if (process.platform !== 'win32') return
    const root = mkdtempSync(path.join(os.tmpdir(), 'codeon-swap-é-'))
    const install = path.join(root, 'Codeon app é')
    const staged = path.join(root, 'staged update é')
    const data = path.join(root, 'Codeon Data é')
    const log = path.join(root, 'updater.log')
    const previousCwd = process.cwd()
    try {
      mkdirSync(path.join(install, 'resources'), { recursive: true })
      writeFileSync(path.join(install, 'Codeon.exe'), 'old-launcher')
      writeFileSync(path.join(install, 'resources', 'old.txt'), 'old')
      mkdirSync(path.join(data, 'chats'), { recursive: true })
      writeFileSync(path.join(data, 'chats', 'chat.json'), 'keep me')
      mkdirSync(path.join(staged, 'resources'), { recursive: true })
      writeFileSync(path.join(staged, 'Codeon.exe'), 'new-launcher')
      writeFileSync(path.join(staged, 'resources', 'new.txt'), 'new')
      process.chdir(install)
      await launchUpdaterHelper({
        installDir: install,
        stagedDir: staged,
        logPath: log,
        tempDir: root,
        parentPid: 999999,
        skipLaunch: true,
      })
      process.chdir(previousCwd)
      await waitFor(
        () =>
          existsSync(path.join(install, 'Codeon.exe')) &&
          readFileSync(path.join(install, 'Codeon.exe'), 'utf8') === 'new-launcher' &&
          !existsSync(staged) &&
          !readdirSync(root).some((entry) => entry.startsWith('Codeon.old-')),
      )
      expect(existsSync(path.join(install, 'resources', 'new.txt'))).toBe(true)
      expect(existsSync(path.join(install, 'resources', 'old.txt'))).toBe(false)
      expect(readFileSync(path.join(data, 'chats', 'chat.json'), 'utf8')).toBe('keep me')
    } finally {
      process.chdir(previousCwd)
      // The helper exits just after it finishes copying. Wait for PowerShell to release its folder.
      await new Promise((resolve) => setTimeout(resolve, 500))
      for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
          rmSync(root, { recursive: true, force: true })
          break
        } catch (error) {
          if (attempt === 49) throw error
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }
    }
  }, 45_000)

  test('restores the old install when copying the update fails', () => {
    if (process.platform !== 'win32') return
    const root = mkdtempSync(path.join(os.tmpdir(), 'codeon-swap-'))
    const install = path.join(root, 'Codeon')
    const staged = path.join(root, 'missing-staged')
    const log = path.join(root, 'updater.log')
    const script = path.join(root, 'apply.ps1')
    try {
      mkdirSync(path.join(install, 'resources'), { recursive: true })
      writeFileSync(path.join(install, 'Codeon.exe'), 'old-launcher')
      writeFileSync(path.join(install, 'resources', 'old.txt'), 'old')
      writeFileSync(script, buildUpdaterScript(), 'utf8')
      const result = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          script,
          '-ParentPid',
          '999999',
          '-InstallDir',
          install,
          '-StagedDir',
          staged,
          '-Launcher',
          'Codeon.exe',
          '-LogPath',
          log,
          '-SkipLaunch',
        ],
        { encoding: 'utf8', windowsHide: true },
      )
      expect(result.status, result.stderr).toBe(0)
      expect(readFileSync(path.join(install, 'Codeon.exe'), 'utf8')).toBe('old-launcher')
      expect(existsSync(path.join(install, 'resources', 'old.txt'))).toBe(true)
      expect(readdirSync(root).filter((entry) => entry.startsWith('Codeon.old-'))).toEqual([])
      expect(readFileSync(log, 'utf8')).toContain('old version restored')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 30_000)
})
