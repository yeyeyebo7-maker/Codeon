export * as WebSearchTool from "./websearch.js"

import type { Context } from "@codeon/plugin/effect/plugin"
import { ToolFailure } from "@codeon/ai/effect"
import { Effect, Schema, Semaphore } from "effect"
import { HttpClientError } from "effect/http"
import { Flag } from "../../flag.js"
import { Form } from "../../form.js"
import { Permission } from "../../permission.js"
import { WebSearch } from "../../websearch.js"
import { WebSearchMcp } from "../../plugin/websearch/mcp.js"

export const name = "websearch"
export const NO_RESULTS = "No search results found. Please try a different query."
const providerSelectionLock = Semaphore.makeUnsafe(1)
const httpErrors = new Map([
  [429, "Web search rate limited (HTTP 429)"],
  [401, "Web search authentication failed (HTTP 401)"],
  [403, "Web search authentication failed (HTTP 403)"],
])
const MAX_RESULTS = 8
const MAX_SNIPPET = 400
const MAX_CONTENT = 3000

export const description = `Search the web using the user's selected search integration. Use this tool whenever the user asks about current information, real people, artists, bands, songs, lyrics, releases, or events, or anything beyond your knowledge cutoff. Do not rely on memory or guess when a search can confirm it.

Never invent a URL. Fetch only URLs that web search returns or the user supplies. Read the search result before you answer. If the results do not contain the answer, say so.

The current year is ${new Date().getFullYear()}. Use this year when searching for recent information or current events.`

export const Input = Schema.Struct({
  query: Schema.String.annotate({ description: "Websearch query" }),
  objective: Schema.String.pipe(Schema.optional).annotate({
    description: "Optional research goal. Defaults to the query.",
  }),
  additional_queries: Schema.Array(Schema.String).pipe(Schema.optional).annotate({
    description: "Optional other search queries to run in the same search request.",
  }),
  live: Schema.Boolean.pipe(Schema.optional).annotate({
    description: "Ask providers that support it for fresh, live results.",
  }),
})

const Output = Schema.Array(
  Schema.Struct({
    url: WebSearch.Result.fields.url,
    title: WebSearch.Result.fields.title,
    published: WebSearch.Result.fields.time.fields.published,
    content: WebSearch.Result.fields.content,
  }),
)
export const Plugin = {
  id: "codeon.tool.websearch",
  effect: Effect.fn("WebSearchTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const forms = yield* Form.Service
    const websearch = yield* WebSearch.Service
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          // Pinned so quick questions call it without searching the catalog first.
          options: flags.current().full_codemode.enabled
            ? { codemode: { pinned: true, idempotent: true } }
            : { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* permission.assert({
                action: name,
                resources: [input.query],
                save: ["*"],
                metadata: input,
                ...Permission.invocation(context),
              })
              const search = (providerID?: WebSearch.ID) =>
                websearch.query(
                  { ...input, providerID },
                  {
                    sessionID: context.sessionID,
                    onProvider: (provider) => context.progress({ provider: provider.id }),
                  },
                )
              const result = yield* search().pipe(
                Effect.catchTag("WebSearch.ProviderRequired", () => {
                  return providerSelectionLock
                    .withPermit(
                      Effect.gen(function* () {
                        if (yield* websearch.default()) return
                        const providers = (yield* ctx.websearch.providers()).data
                        const defaultProvider = providers[0]
                        if (!defaultProvider) return yield* new WebSearch.ProviderRequiredError()
                        const response = yield* forms.ask({
                          sessionID: context.sessionID,
                          title: "Web Search",
                          metadata: { kind: "websearch.provider" },
                          fields: [
                            {
                              key: "choice",
                              description: "Allow Codeon to search the web for up-to-date information?",
                              type: "string",
                              required: true,
                              custom: false,
                              options: [
                                {
                                  value: "allow",
                                  label: `Allow search via ${providers.map((provider) => provider.name).join(", ")}`,
                                },
                                {
                                  value: "choose",
                                  label: "Choose another provider",
                                },
                                { value: "disable", label: "Disable web search" },
                              ],
                            },
                          ],
                        })
                        if (response.status === "cancelled")
                          return yield* Effect.fail(new Error("Web search cancelled"))
                        if (response.answer.choice === "disable") {
                          yield* websearch.select(false)
                          return yield* new WebSearch.DisabledError()
                        }
                        const selection =
                          response.answer.choice === "choose"
                            ? yield* forms.ask({
                                sessionID: context.sessionID,
                                title: "Choose a web search provider",
                                metadata: { kind: "websearch.provider" },
                                fields: [
                                  {
                                    key: "provider",
                                    description: "Choose a provider for web search.",
                                    type: "string",
                                    required: true,
                                    custom: false,
                                    options: [
                                      { value: "auto", label: "Automatic (recommended)" },
                                      ...providers.map((provider) => ({
                                        value: provider.id,
                                        label: provider.name,
                                      })),
                                    ],
                                  },
                                ],
                              })
                            : undefined
                        if (selection?.status === "cancelled")
                          return yield* Effect.fail(new Error("Web search cancelled"))
                        const providerID = selection?.answer.provider ?? "auto"
                        if (providerID === "auto") {
                          yield* websearch.select("auto")
                          return
                        }
                        const provider = providers.find((provider) => provider.id === providerID)
                        if (!provider) return yield* new WebSearch.ProviderRequiredError()
                        yield* websearch.select(provider.id)
                        return provider.id
                      }),
                    )
                    .pipe(
                      Effect.timeoutOrElse({
                        duration: "1 minute",
                        orElse: () => Effect.fail(new Error("Web search cancelled")),
                      }),
                      Effect.flatMap(search),
                    )
                }),
              )
              const limited = result.results.slice(0, MAX_RESULTS).map((hit) => {
                const content = hit.content?.trim()
                const snippet =
                  content && content.length > MAX_SNIPPET ? `${content.slice(0, MAX_SNIPPET).trimEnd()}…` : content
                return { hit, content: snippet }
              })
              const output = limited.map(({ hit, content }) => ({
                url: hit.url,
                ...(hit.title === undefined ? {} : { title: hit.title }),
                ...(content === undefined ? {} : { content }),
                ...(hit.time.published === undefined ? {} : { published: hit.time.published }),
              }))
              let content = NO_RESULTS
              if (limited.length > 0) {
                const blocks: string[] = []
                let size = 0
                for (const { hit, content: snippet } of limited) {
                  const title = hit.title ?? hit.url
                  const published = hit.time.published
                    ? `\nPublished: ${new Date(hit.time.published).toISOString()}`
                    : ""
                  const block = `## [${title}](${hit.url})${published}${snippet ? `\n\n${snippet}` : ""}`
                  if (blocks.length > 0 && size + block.length > MAX_CONTENT) break
                  blocks.push(block)
                  size += block.length + 2
                }
                content = blocks.join("\n\n")
              }
              return { output, content, metadata: { provider: result.providerID } }
            }).pipe(
              Effect.mapError((error) => {
                if (Schema.is(WebSearch.AllProvidersFailedError)(error)) {
                  return new ToolFailure({
                    message: error.message,
                    error,
                    metadata: { providers: error.providers },
                  })
                }
                if (Schema.is(WebSearch.DisabledError)(error))
                  return new ToolFailure({
                    message: "Web search is disabled. Enable it or choose a provider in Settings.",
                    error,
                  })
                if (Schema.is(WebSearch.ProviderNotFoundError)(error))
                  return new ToolFailure({
                    message: `Web search provider not found: ${error.providerID}`,
                    error,
                  })
                if (Schema.is(WebSearch.ProviderRequiredError)(error))
                  return new ToolFailure({
                    message: "No web search provider is configured. Choose a provider in Settings.",
                    error,
                  })
                const fallback = `Unable to search the web for "${input.query}"`
                if (!Schema.is(WebSearch.RequestError)(error))
                  return new ToolFailure({ message: fallback, error })
                const status = HttpClientError.isHttpClientError(error.cause) ? error.cause.response?.status : undefined
                const detail = Schema.is(WebSearchMcp.ToolError)(error.cause)
                  ? error.cause.message
                  : status !== undefined
                    ? (httpErrors.get(status) ?? `Web search request failed (HTTP ${status})`)
                    : error.cause instanceof Error && error.cause.message
                      ? error.cause.message
                      : "request failed"
                return new ToolFailure({
                  message: `${fallback} with ${error.providerID}: ${detail}`,
                  error,
                  metadata: { provider: error.providerID },
                })
              }),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
