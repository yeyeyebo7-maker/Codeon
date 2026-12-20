#!/usr/bin/env bun
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const appDir = path.resolve(import.meta.dir, '..')
const outDir = path.join(appDir, 'dist-electron')
const repoRoot = path.resolve(appDir, '..', '..')

async function buildMain(): Promise<void> {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  for (const name of ['main', 'preload'] as const) {
    await build({
      entryPoints: [path.join(appDir, `src/${name}.ts`)],
      outfile: path.join(outDir, `${name}.cjs`),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['electron'],
      logLevel: 'warning',
    })
  }
}

await buildMain()

const vite = Bun.spawn([process.execPath, 'x', 'vite', '--host', '127.0.0.1', '--port', '5173'], {
  cwd: appDir,
  stdout: 'inherit',
  stderr: 'inherit',
})

async function waitForServer(url: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // not ready yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Vite dev server did not start at ${url}`)
}

try {
  await waitForServer('http://127.0.0.1:5173')
  const electronBin = path.join(
    appDir,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron.exe' : 'electron',
  )
  const command = existsSync(electronBin) ? electronBin : 'electron'
  const electron = Bun.spawn([command, '.'], {
    cwd: appDir,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173',
    },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const code = await electron.exited
  vite.kill()
  process.exit(code)
} catch (error) {
  vite.kill()
  console.error(error)
  process.exit(1)
}
