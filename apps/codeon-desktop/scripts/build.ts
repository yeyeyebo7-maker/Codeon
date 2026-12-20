#!/usr/bin/env bun
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const appDir = path.resolve(import.meta.dir, '..')
const outDir = path.join(appDir, 'dist-electron')

function run(args: string[]): void {
  const result = Bun.spawnSync(args, {
    cwd: appDir,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0) {
    throw new Error(`Command failed (${result.exitCode}): ${args.join(' ')}`)
  }
}

console.log('[codeon] building renderer')
run([process.execPath, 'x', 'vite', 'build'])

console.log('[codeon] building Electron main and preload')
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(appDir, 'src/main.ts')],
  outfile: path.join(outDir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
})

await build({
  entryPoints: [path.join(appDir, 'src/preload.ts')],
  outfile: path.join(outDir, 'preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
})

console.log('[codeon] desktop build complete')
