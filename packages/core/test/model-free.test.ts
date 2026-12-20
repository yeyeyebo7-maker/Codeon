import { Agent } from "@codeon/core/agent"
import { expect } from "bun:test"
import { DateTime, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@codeon/core/effect/app-node-builder"
import { LayerNode } from "@codeon/util/effect/layer-node"
import { Location } from "@codeon/core/location"
import { Model } from "@codeon/core/model"
import { ModelResolver } from "@codeon/core/model-resolver"
import { Project } from "@codeon/core/project"
import { Provider } from "@codeon/core/provider"
import { AbsolutePath } from "@codeon/core/schema"
import { Session } from "@codeon/core/session"
import { SessionRunnerModel } from "@codeon/core/session/runner/model"
import { Money } from "@codeon/schema/money"
import { withEnv } from "./fixture/env"
import { location } from "./fixture/location"
import { it } from "./lib/effect"

const ref = location({ directory: AbsolutePath.make("test") })
const layer = AppNodeBuilder.build(
  LayerNode.group([Provider.node, Model.node, ModelResolver.node, SessionRunnerModel.node]),
  [Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(ref)))],
)
const other = Provider.ID.make("other")

it.effect("a model's speeds are offered only while the model is", () =>
  Effect.gen(function* () {
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    const base = Model.ID.make("base")
    const fast = Model.ID.make("base-fast")
    const orphan = Model.ID.make("gone-fast")
    yield* providers.transform((editor) => {
      editor.update(other, () => {})
      editor.models.update(other, base, () => {})
      editor.models.update(other, fast, (model) => {
        model.experimental = { speed: { base, id: "fast", faster: true } }
      })
      // Its model was removed, for example by a provider that does not offer it.
      editor.models.update(other, orphan, (model) => {
        model.experimental = { speed: { base: Model.ID.make("gone"), id: "fast", faster: true } }
      })
    })
    const available = () => models.available().pipe(Effect.map((list) => list.map((model) => model.id).sort()))
    expect(yield* available()).toEqual([base, fast])

    // Disabling the model, as a workspace's settings do by its ID, takes its speeds with it.
    yield* models.transform((editor) => editor.update(other, base, (model) => void (model.enabled = false)))
    expect(yield* available()).toEqual([])
  }).pipe(Effect.provide(layer)),
)
