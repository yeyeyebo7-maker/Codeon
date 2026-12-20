/**
 * Codeon engine host entry point.
 *
 * The JSON-lines RPC channel uses the real stdout. Any library output is
 * redirected to stderr first so it can never corrupt the protocol.
 * The environment is prepared before the SDK is imported.
 */
import { applyEngineEnv } from './env'

const paths = applyEngineEnv()

const writeProtocol: (chunk: string) => unknown = process.stdout.write.bind(process.stdout)

;(process.stdout as unknown as { write: (chunk: unknown, ...args: unknown[]) => boolean }).write = (
  chunk: unknown,
  ...args: unknown[]
) =>
  (process.stderr.write as unknown as (chunk: unknown, ...rest: unknown[]) => boolean)(
    chunk,
    ...args,
  )

const { runEngine } = await import('./engine')

runEngine(paths, (message) => {
  writeProtocol(`${JSON.stringify(message)}\n`)
}).catch((error) => {
  process.stderr.write(
    `[codeon-engine] fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
  )
  process.exitCode = 1
})
