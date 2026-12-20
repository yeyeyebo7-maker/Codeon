export * as WebResearchPlugin from "./web-research.js"

import { Message } from "@codeon/ai/effect"
import { define } from "@codeon/plugin/effect/plugin"
import type { SessionHooks, SessionRequestMessage } from "@codeon/plugin/effect/session"
import { Cause, Effect } from "effect"
import { Permission } from "../permission.js"
import { Session } from "../session.js"
import { WebSearch } from "../websearch.js"
import {
  classifyResearchPrompt,
  runResearch,
  unavailableResearchOutcome,
  type PageReader,
  type ResearchOutcome,
} from "../web-research.js"

const EXCLUDED_AGENTS = new Set(["title", "compaction", "summary", "researcher"])
const SYNTHETIC_PREFIXES = [
  "<background-result",
  "<system-update",
  "<web-research",
  "<subagent",
  "<goal",
  "[goal",
  "subagent report",
  "user shell command",
  "you are a subagent spawned",
]
const CACHE_LIMIT = 50

export interface ResearchSearch {
  readonly available: WebSearch.Interface["available"]
  readonly query: WebSearch.Interface["query"]
  readonly select?: WebSearch.Interface["select"]
  readonly selection?: () => Effect.Effect<WebSearch.Selection | undefined>
}

export interface ResearchHookDeps {
  readonly websearch: ResearchSearch
  readonly isSubagent: (sessionID: SessionHooks["context"]["sessionID"]) => Effect.Effect<boolean>
  readonly canSearch?: (input: Pick<SessionHooks["context"], "sessionID" | "agent">) => Effect.Effect<boolean>
  readonly readPage?: PageReader
  readonly cache?: Map<string, ResearchOutcome>
}

interface PromptMessage {
  readonly id?: string
  readonly text: string
  readonly metadata?: Record<string, unknown>
}

const textOf = (message: SessionRequestMessage) => Message.text(message)

const isHarnessMessage = (message: SessionRequestMessage, text: string) => {
  const metadata = message.metadata
  if (metadata?.source === "web-research") return true
  if (metadata?.source === "goal" || metadata?.source === "subagent" || metadata?.source === "shell") return true
  const trimmed = text.trimStart().toLowerCase()
  if (trimmed.length === 0) return true
  return SYNTHETIC_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}

const collectPrompts = (messages: ReadonlyArray<SessionRequestMessage>): PromptMessage[] => {
  const prompts: PromptMessage[] = []
  for (const message of messages) {
    if (message.role !== "user") continue
    const text = textOf(message)
    if (isHarnessMessage(message, text)) continue
    prompts.push({ id: message.id, text, metadata: message.metadata })
  }
  return prompts
}

const hashText = (text: string) => {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/**
 * Creates the deterministic pre-model research hook. It runs in code for every model,
 * including local models that do not choose tools on their own.
 */
export const createResearchHook = (deps: ResearchHookDeps) => {
  const cache = deps.cache ?? new Map<string, ResearchOutcome>()

  const remember = (key: string, outcome: ResearchOutcome) => {
    cache.set(key, outcome)
    while (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }

  return (event: SessionHooks["context"]): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (EXCLUDED_AGENTS.has(String(event.agent))) return
      if (yield* deps.isSubagent(event.sessionID).pipe(Effect.catchCause(() => Effect.succeed(false)))) return
      const prompts = collectPrompts(event.messages)
      const last = prompts.at(-1)
      if (!last) return
      const previous = prompts.at(-2)
      const decision = classifyResearchPrompt(last.text, previous?.text)
      if (!decision.needed) return
      if (deps.canSearch) {
        const allowed = yield* deps.canSearch({ sessionID: event.sessionID, agent: event.agent }).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.succeed(false),
          ),
        )
        if (!allowed) return
      }

      const question = decision.followUp ? `${decision.subject}\n(User follow-up: ${last.text.trim()})` : last.text
      const cacheKey = `${String(event.sessionID)}:${last.id ?? hashText(last.text)}:${decision.subject}`
      let outcome = cache.get(cacheKey)
      if (!outcome) {
        const available = yield* deps.websearch.available().pipe(Effect.catchCause(() => Effect.succeed(false)))
        if (!available) {
          outcome = unavailableResearchOutcome({
            question,
            error: "Web search is disabled or no web search provider is configured. Enable web search in Settings.",
          })
        } else {
          outcome = yield* runResearch(
            { question, queryText: decision.subject },
            {
              search: (input) => {
                const searchInput = {
                  query: input.query,
                  ...(input.objective === undefined ? {} : { objective: input.objective }),
                  ...(input.additional_queries === undefined ? {} : { additional_queries: input.additional_queries }),
                  ...(input.live === undefined ? {} : { live: input.live }),
                }
                let retried = false
                const run = (): ReturnType<WebSearch.Interface["query"]> =>
                  deps.websearch.query(searchInput, { sessionID: event.sessionID }).pipe(
                    Effect.catchTag("WebSearch.ProviderRequired", (error) =>
                      Effect.gen(function* () {
                        if (retried || !deps.websearch.select || !deps.websearch.selection) {
                          return yield* Effect.fail(error)
                        }
                        const stored = yield* deps.websearch.selection().pipe(
                          Effect.map((value) => ({ ok: true as const, value })),
                          Effect.catchCause((cause) =>
                            Cause.hasInterruptsOnly(cause)
                              ? Effect.failCause(cause)
                              : Effect.succeed({ ok: false as const, value: undefined }),
                          ),
                        )
                        if (!stored.ok || stored.value !== undefined) return yield* Effect.fail(error)
                        // Only a fresh profile with no saved choice gets the automatic choice.
                        retried = true
                        yield* deps.websearch.select("auto")
                        return yield* run()
                      }),
                    ),
                  )
                return run()
              },
              ...(deps.readPage ? { readPage: deps.readPage } : {}),
            },
          )
        }
        if (outcome.status === "ok" || outcome.status === "no_results") remember(cacheKey, outcome)
      }

      event.messages.push({
        ...Message.user(outcome.evidence),
        metadata: {
          source: "web-research",
          userMessageID: last.id,
          status: outcome.status,
          ...(outcome.provider ? { provider: outcome.provider } : {}),
          ...(outcome.query ? { query: outcome.query } : {}),
          sources: outcome.sources,
        },
      })
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logWarning("automatic web research failed", { cause }).pipe(Effect.asVoid),
      ),
    )
}

export const Plugin = define({
  id: "codeon.research.web",
  effect: Effect.fn("WebResearchPlugin")(function* (ctx) {
    const websearch = yield* WebSearch.Service
    const permission = yield* Permission.Service
    const sessions = yield* Session.Service
    const isSubagent = (sessionID: SessionHooks["context"]["sessionID"]) =>
      sessions.get(sessionID).pipe(
        Effect.map((session) => session.parentID !== undefined),
        Effect.catchCause(() => Effect.succeed(false)),
      )
    const canSearch = (input: Pick<SessionHooks["context"], "sessionID" | "agent">) =>
      Effect.result(
        permission.assertNotDenied({ action: "websearch", resources: ["*"], ...input }),
      ).pipe(
        Effect.map((result) => result._tag === "Success" || result.failure._tag !== "Permission.BlockedError"),
      )
    yield* ctx.session.hook(
      "context",
      createResearchHook({
        websearch: {
          available: websearch.available,
          query: websearch.query,
          select: (selection) => websearch.select(selection),
          ...(websearch.selection ? { selection: () => websearch.selection!() } : {}),
        },
        isSubagent,
        canSearch,
      }),
    )
  }),
})
