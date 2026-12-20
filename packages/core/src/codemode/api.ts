export * as CodeModeApi from "./api.js"

import { makeGlobalNode } from "@codeon/util/effect/app-node"
import { Context, Effect, Layer } from "effect"

export interface Interface {
  readonly fetch: (request: Request) => Effect.Effect<Response, Error>
}

/** Sends a Code Mode `codeon://` request to this process's Codeon API. The server provides the real one. */
export class Service extends Context.Service<Service, Interface>()("@codeon/CodeModeApi") {}

const failing = (message: string): Interface => ({ fetch: () => Effect.fail(new Error(message)) })

export const unavailable = failing("codeon:// URLs are unavailable in this environment.")

export const disabled = failing(
  'codeon:// URLs are off. In a local or dev build, enable them with CODEON_FLAGS=codeon_api or "experimental": { "codeon_api": true }.',
)

export const node = makeGlobalNode({
  service: Service,
  layer: Layer.succeed(Service, unavailable),
  deps: [],
})

/**
 * The API path and query an `codeon:///api/...` URL names.
 * Only that form is accepted: no host (which keeps `codeon://<host>/` free for reaching another server later) and
 * nothing outside `/api/`.
 */
export function path(raw: string) {
  const parsed = URL.parse(raw)
  if (!parsed || !raw.startsWith("codeon:///") || !parsed.pathname.startsWith("/api/"))
    return Effect.fail(
      new TypeError(`Invalid codeon URI "${raw}": use codeon:///api/..., for example "codeon:///api/session".`),
    )
  return Effect.succeed(`${parsed.pathname}${parsed.search}`)
}
