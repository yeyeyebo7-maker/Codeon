export * as WebSearchParallel from "./parallel.js"

import { Effect, Schema } from "effect"
import { HttpClient } from "effect/http"
import { App } from "../../app.js"
import { WebSearchMcp } from "./mcp.js"
import { WebSearchProvider } from "./provider.js"

// Direct Parallel Search API (same endpoint, mode, and result limits used for hosted web research).
export const endpoint = "https://api.parallel.ai/v1/search"

const SearchResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      title: Schema.NullOr(Schema.String).pipe(Schema.optional),
      publish_date: Schema.NullOr(Schema.String).pipe(Schema.optional),
      excerpts: Schema.Array(Schema.String).pipe(Schema.optional),
    }),
  ).pipe(Schema.optional),
})

const MAX_QUERIES = 5
const MAX_RESULTS = 10
const MAX_CONTENT_CHARS = 1_500

export const Plugin = WebSearchProvider.definePlugin({
  id: "parallel",
  name: "Parallel",
  env: "PARALLEL_API_KEY",
  requiresKey: true,
  execute: (input, credential, http, ctx) =>
    Effect.gen(function* () {
      if (credential?.type !== "key" || !credential.key) {
        return yield* Effect.fail(
          new Error("Connect Parallel with an API key (PARALLEL_API_KEY) to use web search"),
        )
      }
      const queries = Array.from(
        new Set(
          [input.query, ...(input.additional_queries ?? [])]
            .map((query) => query.trim())
            .filter(Boolean),
        ),
      ).slice(0, MAX_QUERIES)
      const body = {
        search_queries: queries.length > 0 ? queries : [input.query],
        mode: "fast",
        max_chars_total: 15_000,
        objective: input.objective ?? input.query,
        advanced_settings: {
          max_results: MAX_RESULTS,
          excerpt_settings: { max_chars_per_result: MAX_CONTENT_CHARS },
          ...(input.live
            ? {
                fetch_policy: {
                  max_age_seconds: 600,
                  timeout_seconds: 12,
                  disable_cache_fallback: true,
                },
              }
            : {}),
        },
      }
      const request = WebSearchMcp.postJson(endpoint, body, {
        "User-Agent": App.useragent(ctx.app),
        "x-api-key": credential.key,
      })
      const response = yield* Effect.gen(function* () {
        const raw = yield* HttpClient.withScope(HttpClient.filterStatusOk(http)).execute(request)
        const text = yield* WebSearchMcp.readBody(raw, "Parallel web search")
        return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(SearchResponse))(text.toString("utf8")).pipe(
          Effect.mapError(() => new Error("Parallel web search returned an invalid response")),
        )
      }).pipe(WebSearchMcp.withTimeout("Parallel web search"))

      return (response.results ?? []).slice(0, MAX_RESULTS).map((item) => {
        const published = item.publish_date ? Date.parse(item.publish_date) : undefined
        const excerpts = (item.excerpts ?? []).map((excerpt) => excerpt.trim()).filter(Boolean)
        const content = excerpts.join("\n\n")
        return {
          url: item.url,
          ...(item.title ? { title: item.title } : {}),
          ...(content ? { content: content.slice(0, MAX_CONTENT_CHARS) } : {}),
          time: { ...(published !== undefined && Number.isFinite(published) ? { published } : {}) },
        }
      })
    }),
})
