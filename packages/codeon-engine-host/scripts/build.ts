#!/usr/bin/env bun
/**
 * Build the Codeon engine host.
 *
 * `dist/engine.js` is a Bun-targeted bundle with external dependencies.
 * The desktop app starts it with Bun during development.
 *
 * With `--exe`, also build `dist/codeon-engine[.exe]`: a standalone compiled
 * executable with all dependencies inside. The packaged desktop app starts it.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const packageDir = path.resolve(import.meta.dir, '..')
const repoRoot = path.resolve(packageDir, '..', '..')
const distDir = path.join(packageDir, 'dist')
const outfile = path.join(distDir, 'engine.js')
const exeName = process.platform === 'win32' ? 'codeon-engine.exe' : 'codeon-engine'
const exePath = path.join(distDir, exeName)
const buildExe = process.argv.includes('--exe')

mkdirSync(distDir, { recursive: true })
if (buildExe) {
  for (const stale of ['codeon-engine.exe', 'codeon-engine']) {
    const candidate = path.join(distDir, stale)
    if (existsSync(candidate)) rmSync(candidate, { force: true })
  }
}
for (const entry of readdirSync(distDir)) {
  if (entry.endsWith('.wasm')) rmSync(path.join(distDir, entry), { force: true })
}

// Keep dependencies external: Bun's bundler miscompiles the Effect NodeWS
// re-export, while Bun's runtime resolves the workspace packages correctly.
const result = Bun.spawnSync(
  [
    process.execPath,
    'build',
    'packages/codeon-engine-host/src/index.ts',
    '--target=bun',
    '--packages=external',
    '--outfile',
    outfile,
    '--tsconfig-override',
    'tsconfig.json',
  ],
  {
    cwd: repoRoot,
    stdout: 'inherit',
    stderr: 'inherit',
  },
)

if (result.exitCode !== 0) {
  console.error('[codeon] engine bundle failed')
  process.exit(result.exitCode ?? 1)
}

console.log(`[codeon] engine host built -> ${path.relative(repoRoot, outfile)}`)

if (buildExe) {
  // Bun's bundler rewrites `export * from "ws"` inside Effect's NodeWS module
  // to a reference to an undefined binding. Replace that one module with
  // explicit re-exports so the compiled executable starts cleanly.
  const effectNodeWsPlugin: Bun.BunPlugin = {
    name: 'effect-node-ws',
    setup(build) {
      build.onLoad({ filter: /platform-node-shared[\\/]dist[\\/]NodeWS\.js$/ }, () => ({
        loader: 'js' as const,
        contents: `
import * as ws from "ws";
export const WebSocket = ws.WebSocket;
export const WebSocketServer = ws.WebSocketServer;
export const Server = ws.Server;
export const createWebSocketStream = ws.createWebSocketStream;
export const Receiver = ws.Receiver;
export const Sender = ws.Sender;
export const CONNECTING = ws.CONNECTING;
export const OPEN = ws.OPEN;
export const CLOSING = ws.CLOSING;
export const CLOSED = ws.CLOSED;
export default ws;
`,
      }))
    },
  }

  // The third-party GitLab provider still uses the upstream name for cache paths,
  // auth helpers, environment variables, and CLI hints. Rewrite it to Codeon at build time.
  const legacyName = new RegExp(['open', 'code'].join(''), 'gi')
  const brandGitlabPlugin: Bun.BunPlugin = {
    name: 'brand-gitlab-provider',
    setup(build) {
      build.onLoad({ filter: /gitlab-ai-provider.*\.m?js$/ }, (args) => ({
        loader: 'js' as const,
        contents: readFileSync(args.path, 'utf8').replace(legacyName, (match) =>
          match[0] === 'O' ? 'Codeon' : match[0] === 'o' ? 'codeon' : 'CODEON',
        ),
      }))
    },
  }

  const snapshotModule = (await import(
    pathToFileURL(path.join(repoRoot, 'packages', 'core', 'script', 'models-snapshot.ts')).href
  )) as {
    bundledModelsSnapshot: () => Promise<unknown>
    modelsSnapshotPlugin: (compiled: unknown) => Bun.BunPlugin
  }
  const snapshotPlugin = snapshotModule.modelsSnapshotPlugin(await snapshotModule.bundledModelsSnapshot())

  const compiled = await Bun.build({
    entrypoints: [path.join(packageDir, 'src', 'index.ts')],
    target: 'bun',
    compile: { outfile: exePath },
    plugins: [snapshotPlugin, effectNodeWsPlugin, brandGitlabPlugin],
  })

  if (!compiled.success) {
    for (const log of compiled.logs) console.error(log.level, log.message)
    console.error('[codeon] engine executable failed')
    process.exit(1)
  }

  // Bun's embedded runtime carries a package-name table entry for the upstream CLI.
  // Clear it in place; the replacement keeps the exact byte length.
  const embeddedToken = Buffer.from(['open', 'code'].join(''), 'utf8')
  const embeddedReplacement = Buffer.from('codeon__', 'utf8')
  const executable = readFileSync(exePath)
  let patched = 0
  for (let offset = executable.indexOf(embeddedToken); offset !== -1; offset = executable.indexOf(embeddedToken, offset + 1)) {
    embeddedReplacement.copy(executable, offset)
    patched++
  }
  if (patched > 0) writeFileSync(exePath, executable)

  console.log(`[codeon] engine executable built -> ${path.relative(repoRoot, exePath)} (${patched} embedded token(s) normalized)`)
}
