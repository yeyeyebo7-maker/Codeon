import { expect, test } from "bun:test"
import { ChatCompletions } from "@codeon/ai/apis"
import { Bus } from "@codeon/core/bus"
import { Database } from "@codeon/core/database/database"
import { AppNodeBuilder } from "@codeon/core/effect/app-node-builder"
import { Instructions } from "@codeon/core/instructions/index"
import { Project } from "@codeon/core/project"
import { ProjectTable } from "@codeon/core/project/sql"
import { AbsolutePath } from "@codeon/core/schema"
import { SessionEvent } from "@codeon/core/session/event"
import { SessionHistory } from "@codeon/core/session/history"
import { SessionInbox } from "@codeon/core/session/inbox"
import { InstructionState } from "@codeon/core/session/instruction-state"
import { SessionMessage } from "@codeon/core/session/message"
import { SessionModelRequest } from "@codeon/core/session/model-request"
import { SessionProjector } from "@codeon/core/session/projector"
import { SessionRunnerModel } from "@codeon/core/session/runner/model"
import { toLLMMessages } from "@codeon/core/session/runner/to-llm-message"
import { SessionSchema } from "@codeon/core/session/schema"
import { SessionTable } from "@codeon/core/session/sql"
import { SessionStore } from "@codeon/core/session/store"
import { LayerNode } from "@codeon/util/effect/layer-node"
import { Agent } from "@codeon/core/agent"
import { Credential } from "@codeon/schema/credential"
import { Model } from "@codeon/schema/model"
import { Money } from "@codeon/schema/money"
import { Provider } from "@codeon/schema/provider"
import { DateTime, Effect, Schema } from "effect"
import { languageModel } from "../../ai/test/lib/model"
import { testEffect } from "./lib/effect"

const build = Agent.defaultID
const sessionID = SessionSchema.ID.make("ses_model_switch_context")
const refA = Model.Ref.make({ id: Model.ID.make("model-a"), providerID: Provider.ID.make("provider-a") })
const refB = Model.Ref.make({ id: Model.ID.make("model-b"), providerID: Provider.ID.make("provider-b") })
const variantB = Model.Ref.make({
  id: Model.ID.make("model-b"),
  providerID: Provider.ID.make("provider-b"),
  variant: Model.VariantID.make("high"),
})
const messageID = (value: string) => SessionMessage.ID.make(`msg_${value}`)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionInbox.node, SessionStore.node]),
    [Bus.node.replace(Bus.configured({ persist: true }))],
  ),
)

const setup = Effect.gen(function* () {
  const database = yield* Database.Service
  const bus = yield* Bus.Service
  const inbox = yield* SessionInbox.Service
  yield* database.db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .run()
  yield* database.db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: Project.ID.global,
      slug: "model-switch-context",
      directory: "/project",
      title: "Model switch context",
      version: "test",
      agent: build,
      model: refA,
    })
    .run()
  const instructions = Instructions.make({
    key: Instructions.Key.make("test/context"),
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.succeed("Initial context"),
    render: { initial: String, changed: (_previous, value) => value, removed: () => "removed" },
  })
  yield* InstructionState.prepare(database.db, bus, instructions, sessionID)

  const user = Effect.fnUntraced(function* (text: string) {
    const id = messageID(`user-${text.replace(/[^a-z0-9]+/gi, "-")}`)
    yield* inbox.admit({ id, sessionID, item: { type: "user", payload: { text }, delivery: "steer" } })
    yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID: id })
    return id
  })

  const assistant = Effect.fnUntraced(function* (id: string, reasoning: string, text: string) {
    yield* bus.publish(SessionEvent.Step.Started, {
      sessionID,
      assistantMessageID: id,
      agent: build,
      model: refA,
      started: 0,
    })
    yield* bus.publish(SessionEvent.Reasoning.Started, { sessionID, assistantMessageID: id, ordinal: 0 })
    yield* bus.publish(SessionEvent.Reasoning.Ended, {
      sessionID,
      assistantMessageID: id,
      ordinal: 0,
      text: reasoning,
    })
    yield* bus.publish(SessionEvent.Text.Started, { sessionID, assistantMessageID: id, ordinal: 1 })
    yield* bus.publish(SessionEvent.Text.Ended, { sessionID, assistantMessageID: id, ordinal: 1, text })
    yield* bus.publish(SessionEvent.Tool.Input.Started, {
      sessionID,
      assistantMessageID: id,
      id: "call_a",
      name: "read",
    })
    yield* bus.publish(SessionEvent.Tool.Called, {
      sessionID,
      assistantMessageID: id,
      id: "call_a",
      input: { path: "a.txt" },
      executed: false,
    })
    yield* bus.publish(SessionEvent.Tool.Success, {
      sessionID,
      assistantMessageID: id,
      id: "call_a",
      content: [{ type: "text", text: "A file" }],
      executed: false,
    })
    yield* bus.publish(SessionEvent.Step.Ended, {
      sessionID,
      assistantMessageID: id,
      finish: "stop",
      cost: Money.USD.zero,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    })
  })

  return { db: database.db, bus, instructions, user, assistant }
})

it.effect("starts the target model clean after a cross-model switch and keeps same-model history", () =>
  Effect.gen(function* () {
    const s = yield* setup
    yield* s.user("Before switch")
    yield* s.assistant("msg_assistant_a", "A hidden plan", "I am model A")
    yield* s.bus.publish(SessionEvent.ModelSelected, { sessionID, model: refB })
    const afterSwitch = yield* s.user("After switch")

    const boundaryB = { ref: refB }
    const forB = yield* SessionHistory.entriesForRunner(s.db, sessionID, undefined, boundaryB)
    expect(forB.entries.map((entry) => entry.message.type)).toEqual(["user"])
    expect(forB.entries[0]?.message.id).toBe(afterSwitch)

    const previewB = yield* SessionHistory.preview(s.db, sessionID, s.instructions, boundaryB)
    expect(previewB.messages.map((message) => message.id)).toEqual([afterSwitch])

    // A same-model variant change keeps the history that followed the cross-model switch.
    yield* s.bus.publish(SessionEvent.ModelSelected, { sessionID, model: variantB })
    const variantUser = yield* s.user("Variant follow-up")
    const forVariant = yield* SessionHistory.entriesForRunner(s.db, sessionID, undefined, { ref: variantB })
    expect(forVariant.entries.map((entry) => entry.message.type)).toEqual(["user", "model-switched", "user"])
    expect(forVariant.entries.at(-1)?.message.id).toBe(variantUser)
    expect(forVariant.entries.some((entry) => entry.message.id === messageID("msg_assistant_a"))).toBe(false)

    // Switching back is also clean.
    yield* s.bus.publish(SessionEvent.ModelSelected, { sessionID, model: refA })
    const backToA = yield* s.user("Back to A")
    const forA = yield* SessionHistory.entriesForRunner(s.db, sessionID, undefined, { ref: refA })
    expect(forA.entries.map((entry) => entry.message.id)).toEqual([backToA])
    const previewA = yield* SessionHistory.preview(s.db, sessionID, s.instructions, { ref: refA })
    expect(previewA.messages.map((message) => message.id)).toEqual([backToA])
  }),
)

test("drop old reasoning when a different model or credential replays an assistant turn", () => {
  const created = DateTime.makeUnsafe(0)
  const oldModel = Model.Ref.make({ id: Model.ID.make("model-a"), providerID: Provider.ID.make("provider-a") })
  const assistant = SessionMessage.Assistant.make({
    id: messageID("old-assistant"),
    type: "assistant",
    agent: build,
    model: oldModel,
    credentialID: Credential.ID.make("cred_old"),
    content: [
      SessionMessage.AssistantReasoning.make({
        type: "reasoning",
        text: "Old hidden reasoning",
        native: { signature: "sig_old" },
      }),
      SessionMessage.AssistantText.make({ type: "text", text: "Old answer" }),
    ],
    finish: "stop",
    time: { created, completed: created },
  })

  expect(toLLMMessages([assistant], refB)[0]?.content).toEqual([{ type: "text", text: "Old answer" }])
  expect(
    toLLMMessages([assistant], oldModel, undefined, undefined, Credential.ID.make("cred_new"))[0]?.content,
  ).toEqual([{ type: "text", text: "Old answer" }])
  expect(toLLMMessages([assistant], oldModel)[0]?.content).toEqual([
    { type: "reasoning", text: "Old hidden reasoning", native: { "provider-a": { signature: "sig_old" } } },
    { type: "text", text: "Old answer", native: undefined },
  ])
})

test("baseTranscript appends the active model identity from the target ref", () => {
  const resolved = SessionRunnerModel.resolved(
    languageModel({
      id: "model-b",
      provider: "provider-b",
      api: ChatCompletions.with({ baseURL: "https://api.example.test/v1" }),
    }),
    {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      cost: [],
      limit: { context: 128_000, output: 4096 },
    },
  )
  const agent = { ...Agent.Info.make(Agent.Info.default(build)), system: "Agent prompt" }
  const transcript = SessionModelRequest.baseTranscript({
    agent,
    model: resolved,
    tools: { definitions: [], execute: () => Effect.die("unused") },
    initial: [{ key: Instructions.Key.make("test/context"), text: "Initial context" }],
    messages: [],
  })
  const notice = transcript.system.at(-1)
  expect(notice?.text).toBe(
    "Active model for this request: provider-b/model-b. If asked which model you are, use this identity.",
  )
  expect(transcript.system.slice(0, 2).map((part) => part.text)).toEqual(["Agent prompt", "Initial context"])
})

test("baseTranscript includes the requested variant in the active model notice", () => {
  const resolved = SessionRunnerModel.resolved(
    languageModel({
      id: "model-b",
      provider: "provider-b",
      api: ChatCompletions.with({ baseURL: "https://api.example.test/v1" }),
    }),
    {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      cost: [],
      limit: { context: 128_000, output: 4096 },
      variant: Model.VariantID.make("high"),
    },
  )
  const transcript = SessionModelRequest.baseTranscript({
    agent: Agent.Info.make(Agent.Info.default(build)),
    model: resolved,
    tools: { definitions: [], execute: () => Effect.die("unused") },
    initial: [],
    messages: [],
  })
  expect(transcript.system.at(-1)?.text).toBe(
    "Active model for this request: provider-b/model-b (variant: high). If asked which model you are, use this identity.",
  )
})
