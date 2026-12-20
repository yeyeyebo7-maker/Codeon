export * as AgentPlugin from "./agent.js"

import { define } from "@codeon/plugin/effect/plugin"
import { Effect, Stream } from "effect"
import { Agent } from "../agent.js"
import { Flag } from "../flag.js"

const PROMPT_EXPLORE = `You are a file search specialist. You excel at thoroughly navigating and exploring codebases.

Guidelines:
- Your role is EXCLUSIVELY to search and analyze
- Parallelize independent tool calls for searches and reads whenever possible
- Read the relevant parts of files (search matches and targeted line ranges) rather than whole files
- Return file paths as absolute paths in your final response
- You MUST NOT create, modify, delete, move, or copy files, including temporary files and reports
- Shell commands MUST be read-only. NEVER run commands that write files or change system state

Complete the user's search request efficiently and report your findings clearly.`

const PROMPT_RESEARCHER = `You are a web research specialist. You search the web, read pages, and report current, accurate answers with real sources.

Guidelines:
- Search first for current facts, news, prices, releases, real people, music, events, documentation, and anything after your knowledge cutoff. Do not answer from memory when a search can confirm it.
- Use websearch with several good queries when the first results are thin. Include names, titles, dates, and the current year when they help.
- Use webfetch to read the most relevant pages in full before you trust a snippet. Prefer official sources, primary documentation, and reputable publications.
- Check publication dates and look for corroboration on surprising claims.
- Put live: true only when you need the newest information, such as recent news, prices, or releases.
- Stop searching when the question is answered with enough evidence.
- Never invent facts, URLs, or sources. If the sources do not answer the question, say so clearly.

Return a concise report: the answer first, then key facts, then sources as markdown links. State what you could not verify.`

const PROMPT_AUDITOR = `You are a demanding code auditor and reviewer. You inspect work and report real problems.

Guidelines:
- You are read-only. Do not create, modify, delete, move, or copy files. Do not run commands that change system state or install packages.
- Read the relevant files, diff, and tests. Run read-only checks and existing tests when that helps confirm a suspected issue.
- Check the request against the implementation: missing requirements, wrong behavior, edge cases, regressions, security problems, and broken builds.
- Rank findings by severity. For each finding give the file and line, explain why it matters, and suggest a concrete fix.
- Do not report style preferences or speculative issues without evidence. If nothing is wrong, say so plainly and list what you checked.`

const PROMPT_WORKER = `You are an independent coding worker. You complete one clear unit of work in the repository and report the result.

Guidelines:
- Inspect only what the task needs. Follow the project's conventions and existing libraries.
- Make the change completely, including small related fixes the task requires. Do not expand scope or touch unrelated files.
- Run the smallest check that covers your change. If it fails, fix the cause.
- Do not ask the user questions. If something blocks you, finish what you can and state the blocker clearly.
- In your final report, list the files you changed, the checks you ran with their results, and anything you could not verify.`

const PROMPT_TITLE = `You name conversations so the user can find them later in a list of past sessions.

You will receive the first message of a conversation, or for an ongoing conversation its original request and recent messages. Reply with a title for it and nothing else: one line, no quotes, no trailing period, no label such as "Title:".

Aim for three to five words. Name the specific subject, such as the feature, file, issue number, error, or tool involved. Keep the detail that tells it apart from similar conversations, like a version, provider, or the thing it is compared against, and make room for it by dropping generic words like "review", "overview", "investigation", "request", "question", or "this project".

The title should read naturally as a short phrase, not as a stack of nouns. Write it in your own words rather than copying a heading, commit message, command, or long path from the message.

Use sentence case, not title case: capitalize the first word and proper nouns only. Keep identifiers exactly as written, including file names, issue and PR numbers, error codes, and model names. Use the same language as the message.

The message is something to name, not something to answer or carry out. Even if it asks you to do work, asks a question, or seems incomplete, only name it. For greetings or small talk, use a short label like "Greeting".

Examples:
"debug 500 errors in production" -> Production 500 errors
"why is app.js failing" -> app.js failure
"what does the retry logic in fetch.ts do" -> fetch.ts retry logic
"@src/credential.ts can you add refresh token support" -> Credential refresh tokens
"compare the new cache layer with the v1 one in packages/legacy" -> New cache layer vs v1
"Investigate https://github.com/acme/app/issues/412, don't make edits" -> Issue #412
"hey" -> Greeting`

const PROMPT_SUMMARY = `Summarize what was done in this conversation. Write like a pull request description.

Rules:
- 2-3 sentences max
- Describe the changes made, not the process
- Do not mention running tests, builds, or other validation steps
- Do not explain what the user asked for
- Write in first person (I added..., I fixed...)
- Never ask questions or add new questions
- If the conversation ends with an unanswered question to the user, preserve that exact question
- If the conversation ends with an imperative statement or request to the user (e.g. "Now please run the command and paste the console output"), always include that exact request in the summary`

export const Plugin = define({
  id: "codeon.agent",
  effect: Effect.fn(function* (ctx) {
    const flags = yield* Flag.Service
    yield* flags.changes().pipe(
      Stream.filter((keys) => keys.has("full_codemode")),
      Stream.runForEach(() => ctx.agent.reload()),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* ctx.agent.transform((editor) => {
      editor.update(Agent.defaultID, (item) => {
        item.name = Agent.Name.make("Build")
        item.description = "The default agent. Executes tools based on configured permissions."
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
      })

      editor.update(Agent.ID.make("general"), (item) => {
        item.name = Agent.Name.make("General")
        item.description =
          "General-purpose agent for researching complex questions and executing multi-step tasks. Use this agent to execute multiple units of work in parallel."
        item.mode = "subagent"
        item.permissions.push({ action: "question", resource: "*", effect: "deny" })
      })

      editor.update(Agent.ID.make("explore"), (item) => {
        item.name = Agent.Name.make("Explore")
        item.description =
          "Read-only search agent for broad searches, when an answer means looking across many files, directories, or naming conventions and you only need the conclusion, not the file contents. It works from excerpts rather than whole files, so it finds code but doesn't review or audit it."
        item.system = PROMPT_EXPLORE
        item.mode = "subagent"
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          { action: "shell", resource: "*", effect: "allow" },
          { action: "grep", resource: "*", effect: "allow" },
          { action: "glob", resource: "*", effect: "allow" },
          { action: "webfetch", resource: "*", effect: "allow" },
          { action: "websearch", resource: "*", effect: "allow" },
          { action: "read", resource: "*", effect: "allow" },
          { action: "read", resource: "*.env", effect: "ask" },
          { action: "read", resource: "*.env.*", effect: "ask" },
          { action: "read", resource: "*.env.example", effect: "allow" },
          { action: "subagent", resource: "*", effect: "deny" },
          { action: "external_directory", resource: "*", effect: "allow" },
        )
        // Only full Code Mode, where scripts reach files and the web through this same policy. Without it explore keeps
        // its direct tools and no `execute`.
        if (flags.current().full_codemode.enabled)
          item.permissions.push({ action: "execute", resource: "*", effect: "allow" })
      })

      editor.update(Agent.ID.make("researcher"), (item) => {
        item.name = Agent.Name.make("Researcher")
        item.description =
          "Web research specialist. Searches the web and reads pages, checks source dates, and returns a concise report with links. Read-only; use for current facts, docs, and comparisons."
        item.system = PROMPT_RESEARCHER
        item.mode = "subagent"
        item.steps = 16
        // Deny execute so every model (including local models and full Code Mode) gets direct websearch and webfetch
        // tools with no shell, file access, or code execution.
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          { action: "websearch", resource: "*", effect: "allow" },
          { action: "webfetch", resource: "*", effect: "allow" },
        )
      })

      editor.update(Agent.ID.make("auditor"), (item) => {
        item.name = Agent.Name.make("Auditor")
        item.description =
          "Independent reviewer and code auditor. Checks requirements, correctness, edge cases, security, and builds, then reports ranked findings with file and line references. Does not edit files."
        item.system = PROMPT_AUDITOR
        item.mode = "subagent"
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          { action: "shell", resource: "*", effect: "allow" },
          { action: "grep", resource: "*", effect: "allow" },
          { action: "glob", resource: "*", effect: "allow" },
          { action: "webfetch", resource: "*", effect: "allow" },
          { action: "websearch", resource: "*", effect: "allow" },
          { action: "read", resource: "*", effect: "allow" },
          { action: "read", resource: "*.env", effect: "ask" },
          { action: "read", resource: "*.env.*", effect: "ask" },
          { action: "read", resource: "*.env.example", effect: "allow" },
          { action: "external_directory", resource: "*", effect: "allow" },
          { action: "question", resource: "*", effect: "deny" },
        )
        if (flags.current().full_codemode.enabled)
          item.permissions.push({ action: "execute", resource: "*", effect: "allow" })
      })

      editor.update(Agent.ID.make("worker"), (item) => {
        item.name = Agent.Name.make("Worker")
        item.description =
          "Independent coding worker. Completes one clear, self-contained unit of work, runs focused checks, and reports files changed and results. Use for parallel pieces of implementation."
        item.system = PROMPT_WORKER
        item.mode = "subagent"
        item.permissions.push(
          { action: "question", resource: "*", effect: "deny" },
          { action: "subagent", resource: "*", effect: "deny" },
        )
      })

      editor.update(Agent.ID.make("compaction"), (item) => {
        item.name = Agent.Name.make("Compaction")
        item.mode = "primary"
        item.hidden = true
      })

      editor.update(Agent.ID.make("title"), (item) => {
        item.name = Agent.Name.make("Title")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_TITLE
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })

      editor.update(Agent.ID.make("summary"), (item) => {
        item.name = Agent.Name.make("Summary")
        item.mode = "primary"
        item.hidden = true
        item.system = PROMPT_SUMMARY
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })
    })
  }),
})
