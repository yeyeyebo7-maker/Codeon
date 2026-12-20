import { expect, test } from "bun:test"
import { SessionSystemPrompt } from "@codeon/core/session/system-prompt"

test("renders the default system prompt instructions", () => {
  const prompt = SessionSystemPrompt.make(["edit", "read", "shell"])
  expect(prompt).not.toContain("${CODEON_TOOL_GUIDANCE}")
  expect(prompt).toContain("Use the edit tool for targeted changes to existing text files")
  expect(prompt).not.toContain("use the `question` tool")
  expect(prompt).not.toContain("use the `websearch` tool")
})

test("tells models to search the web instead of guessing when websearch is available", () => {
  const withWebsearch = SessionSystemPrompt.make(["execute", "websearch"])
  expect(withWebsearch).toContain("use the `websearch` tool before answering")
  expect(withWebsearch).toContain("Do not invent facts, lyrics, links, or sources")
  expect(withWebsearch).toContain("say so instead of guessing")

  const codeMode = SessionSystemPrompt.make(["execute"], { websearch: true })
  expect(codeMode).toContain("use the `websearch` tool before answering")
})

test("renders question guidance only when the question tool is available", () => {
  const withQuestion = SessionSystemPrompt.make(["execute", "question"])
  expect(withQuestion).not.toContain("${CODEON_TOOL_GUIDANCE}")
  expect(withQuestion).toContain("use the `question` tool instead of asking in plain text")
  expect(withQuestion).toContain("at the end of a turn")

  const withoutQuestion = SessionSystemPrompt.make(["execute", "subagent"])
  expect(withoutQuestion).not.toContain("${CODEON_TOOL_GUIDANCE}")
  expect(withoutQuestion).not.toContain("use the `question` tool")
})
