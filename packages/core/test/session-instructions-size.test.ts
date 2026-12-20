import { expect, test } from "bun:test"
import { Effect } from "effect"
import { SessionInstructions } from "@codeon/core/session/instructions"

test("instruction files larger than 512 KiB are read instead of skipped", async () => {
  const content = "instruction ".repeat(55_000)
  expect(content.length).toBeGreaterThan(512 * 1024)
  expect(content.length).toBeLessThan(SessionInstructions.MAX_BYTES)
  const bytes = new TextEncoder().encode(content)
  const environment = {
    available: true,
    files: {
      read: () =>
        Effect.succeed({
          info: { size: bytes.byteLength },
          bytes,
        }),
    },
  } as any

  const file = await Effect.runPromise(SessionInstructions.readFile(environment, "/instructions/AGENTS.md"))

  expect(file && "content" in file ? file.content.length : 0).toBe(content.length)
})
