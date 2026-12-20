export * as WebSearch from "./websearch.js"

import { WebSearch } from "@codeon/schema/websearch"
import type { Session } from "@codeon/schema/session"
import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { HttpClientError } from "effect/http"
import { makeLocationNode } from "@codeon/util/effect/app-node"
import { Bus } from "./bus.js"
import { KV } from "./kv.js"
import { WebSearchMcp } from "./plugin/websearch/mcp.js"
import { State } from "./state.js"

export const ID = WebSearch.ID
export type ID = WebSearch.ID

export const Provider = WebSearch.Provider
export type Provider = WebSearch.Provider

export { Event } from "@codeon/schema/websearch"

export const Input = WebSearch.Input
export type Input = WebSearch.Input
export type ProviderInput = WebSearch.ProviderInput

export const Result = WebSearch.Result
export type Result = WebSearch.Result

export const Response = WebSearch.Response
export type Response = WebSearch.Response

export const ProviderKey = "websearch:provider"
export const Selection = Schema.Union([ID, Schema.Literal("auto"), Schema.Literal("random"), Schema.Literal(false)])
export type Selection = typeof Selection.Type

export interface ProviderImplementation extends Provider {
  readonly execute: (input: ProviderInput) => Effect.Effect<readonly Result[], unknown>
}

export class ProviderRequiredError extends Schema.TaggedError<ProviderRequiredError>()(
  "WebSearch.ProviderRequired",
  {},
) {}

export class ProviderNotFoundError extends Schema.TaggedError<ProviderNotFoundError>()("WebSearch.ProviderNotFound", {
  providerID: ID,
}) {}

export class DisabledError extends Schema.TaggedError<DisabledError>()("WebSearch.Disabled", {}) {}

export class RequestError extends Schema.TaggedError<RequestError>()("WebSearch.Request", {
  providerID: ID,
  cause: Schema.Defect(),
}) {}

export class AllProvidersFailedError extends Schema.TaggedError<AllProvidersFailedError>()(
  "WebSearch.AllProvidersFailed",
  {
    message: Schema.String,
    providers: Schema.Array(Schema.String),
  },
) {}

export type Error =
  | ProviderRequiredError
  | ProviderNotFoundError
  | DisabledError
  | RequestError
  | AllProvidersFailedError

export interface Interface extends State.Transformable<Editor> {
  readonly available: () => Effect.Effect<boolean>
  readonly providers: () => Effect.Effect<readonly Provider[]>
  readonly default: () => Effect.Effect<Provider | undefined, DisabledError>
  /** Saved selection, including one whose provider is currently unavailable. */
  readonly selection?: () => Effect.Effect<Selection | undefined>
  readonly select: (selection: Selection) => Effect.Effect<void>
  readonly query: (
    input: Input,
    options?: {
      readonly sessionID?: Session.ID
      readonly onProvider?: (provider: Provider) => Effect.Effect<void>
    },
  ) => Effect.Effect<Response, Error>
}

export class Service extends Context.Service<Service, Interface>()("@codeon/WebSearch") {}

type Data = {
  readonly providers: Map<ID, ProviderImplementation>
  selection?: Selection
}

export type Editor = {
  add: (provider: ProviderImplementation) => void
  list: () => readonly ProviderImplementation[]
  remove: (id: ID) => void
  default: {
    get: () => Selection | undefined
    set: (selection: Selection) => void
  }
}

// Keyless providers are tried in this order. Unknown providers follow in name order.
const AUTO_ORDER = ["exa", "parallel", "tavily", "tinyfish", "firecrawl", "perplexity"]

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const kv = yield* KV.Service
    const decodeResults = Schema.decodeUnknownEffect(Schema.Array(Result))
    const cooldowns = new Map<ID, { until: number; error: RequestError }>()

    const providers = (data: Data) =>
      Array.from(data.providers.values(), (provider) => ({
        id: provider.id,
        name: provider.name,
      })).toSorted((a, b) => a.name.localeCompare(b.name))

    const ordered = (data: Data) =>
      Array.from(data.providers.values()).toSorted((a, b) => {
        const rank = (id: string) => {
          const index = AUTO_ORDER.indexOf(id)
          return index === -1 ? AUTO_ORDER.length : index
        }
        return rank(a.id) - rank(b.id) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
      })

    const state = State.create<Data, Editor>({
      initial: () => ({ providers: new Map() }),
      editor: (editor) => ({
        add: (provider) => editor.providers.set(provider.id, provider),
        list: () => Array.from(editor.providers.values()),
        remove: (id) => editor.providers.delete(id),
        default: {
          get: () => editor.selection,
          set: (selection) => (editor.selection = selection),
        },
      }),
      notify: State.changes(providers, () => bus.publish(WebSearch.Event.Updated, {}).pipe(Effect.asVoid)),
    })

    const requireProvider = (providers: Map<ID, ProviderImplementation>, providerID: ID) => {
      const provider = providers.get(providerID)
      return provider ? Effect.succeed(provider) : Effect.fail(new ProviderNotFoundError({ providerID }))
    }

    const selection = Effect.fn("WebSearch.selection")(function* () {
      const data = state.get()
      if (
        data.selection === false ||
        data.selection === "auto" ||
        data.selection === "random" ||
        (typeof data.selection === "string" && data.providers.has(data.selection))
      )
        return data.selection
      const stored = yield* kv.get(ProviderKey)
      const decoded = Schema.decodeUnknownOption(Selection)(stored)
      if (stored !== undefined && Option.isNone(decoded)) yield* kv.remove(ProviderKey)
      return Option.getOrUndefined(decoded)
    })

    const activeCooldown = (id: ID, now: number) => {
      const cooldown = cooldowns.get(id)
      if (!cooldown) return undefined
      if (cooldown.until <= now || !state.get().providers.has(id)) {
        cooldowns.delete(id)
        return undefined
      }
      return cooldown
    }

    const defaultProvider = Effect.fn("WebSearch.default")(function* (choice: Selection | undefined) {
      if (choice === false) return yield* new DisabledError()
      const data = state.get()
      if (choice === "auto" || choice === "random") {
        const now = yield* Clock.currentTimeMillis
        const all = ordered(data)
        return all.find((provider) => !activeCooldown(provider.id, now)) ?? all[0]
      }
      if (!choice) return undefined
      return data.providers.get(choice)
    })

    return Service.of({
      transform: state.transform,
      reload: state.reload,
      available: Effect.fn("WebSearch.available")(function* () {
        if (state.get().providers.size === 0) return false
        return (yield* selection()) !== false
      }),
      providers: Effect.fn("WebSearch.providers")(function* () {
        return providers(state.get())
      }),
      default: Effect.fn("WebSearch.defaultInfo")(function* () {
        const provider = yield* defaultProvider(yield* selection())
        return provider && { id: provider.id, name: provider.name }
      }),
      selection: () => selection(),
      select: Effect.fn("WebSearch.select")(function* (selection) {
        yield* kv.set(ProviderKey, selection)
      }),
      query: Effect.fn("WebSearch.query")(function* (input, options) {
        const choice = input.providerID ? undefined : yield* selection()
        const auto = input.providerID === undefined && (choice === undefined || choice === "auto" || choice === "random")
        if (choice === false) return yield* new DisabledError()
        let provider = input.providerID
          ? yield* requireProvider(state.get().providers, input.providerID)
          : yield* defaultProvider(choice)
        if (!provider) return yield* new ProviderRequiredError()

        const run = (candidate: ProviderImplementation) =>
          Effect.gen(function* () {
            if (options?.onProvider) yield* options.onProvider({ id: candidate.id, name: candidate.name })
            const { providerID: _providerID, ...providerInput } = input
            const result = yield* candidate
              .execute(providerInput)
              .pipe(Effect.flatMap(decodeResults), Effect.result)
            if (result._tag === "Success")
              return { ok: true as const, response: new Response({ providerID: candidate.id, results: result.success }) }
            return { ok: false as const, cause: result.failure }
          })

        if (!auto) {
          const result = yield* run(provider)
          if (result.ok) return result.response
          return yield* new RequestError({ providerID: provider.id, cause: result.cause })
        }

        const failures: string[] = []
        let lastError: RequestError | undefined
        const orderedProviders = ordered(state.get())
        if (orderedProviders.length === 0) return yield* new ProviderRequiredError()

        // Try each provider once, in fixed order, skipping providers still in cooldown.
        for (const candidate of orderedProviders) {
          const now = yield* Clock.currentTimeMillis
          const cooldown = activeCooldown(candidate.id, now)
          if (cooldown) {
            if (orderedProviders.length === 1) lastError = cooldown.error
            failures.push(`${candidate.id}: cooling down after an earlier failure`)
            continue
          }
          const result = yield* run(candidate)
          if (result.ok) return result.response
          const error = new RequestError({ providerID: candidate.id, cause: result.cause })
          lastError = error
          const until = failoverUntil(result.cause, yield* Clock.currentTimeMillis)
          if (until !== undefined) {
            cooldowns.set(candidate.id, { until, error })
            failures.push(`${candidate.id}: ${describeFailure(result.cause)}`)
            continue
          }
          // Auth, configuration and other non-retryable failures stay visible immediately.
          return yield* error
        }

        if (lastError && failures.length <= 1) return yield* lastError
        const message = failures.length
          ? `Web search failed for all available providers. ${failures.join("; ")}`
          : "Web search failed: all providers are cooling down. Try again in a few minutes."
        return yield* new AllProvidersFailedError({
          message,
          providers: Array.from(cooldowns.keys()),
        })
      }),
    })
  }),
)

const QUOTA_COOLDOWN = 15 * 60_000

// Rate limits, used-up quotas and provider-reported errors move an automatic search to the next provider.
// Auth, server and network failures stay visible instead.
function failoverUntil(cause: unknown, now: number) {
  if (Schema.is(WebSearchMcp.ToolError)(cause)) return now + QUOTA_COOLDOWN
  if (!HttpClientError.isHttpClientError(cause)) return
  const status = cause.response?.status
  if (status === 429) return now + cooldownMillis(cause.response?.headers["retry-after"], now)
  if (status === 402 || status === 432) return now + QUOTA_COOLDOWN
}

function describeFailure(cause: unknown): string {
  if (Schema.is(WebSearchMcp.ToolError)(cause)) return cause.message
  if (HttpClientError.isHttpClientError(cause)) {
    const status = cause.response?.status
    if (status !== undefined) return `HTTP ${status}`
  }
  if (cause instanceof Error && cause.message) return cause.message
  return "request failed"
}

function cooldownMillis(value: string | undefined, now: number) {
  if (!value?.trim()) return 60_000
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : 60_000
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - now) : 60_000
}

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Bus.node, KV.node],
})
