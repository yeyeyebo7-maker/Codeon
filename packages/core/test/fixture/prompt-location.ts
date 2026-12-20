import type { FileSystem } from "@codeon/core/filesystem"
import { Bus } from "@codeon/core/bus"
import { Image } from "@codeon/core/image"
import { LocationServiceMap } from "@codeon/core/location-service-map"
import { makeLocationServiceMap } from "./location-service-map"
import type { LocationServices } from "@codeon/core/location-services"
import { Plugin } from "@codeon/core/plugin"
import { PluginHooks } from "@codeon/core/plugin/hooks"
import { Skill } from "@codeon/core/skill"
import type { Location } from "@codeon/schema/location"
import { makeGlobalNode } from "@codeon/util/effect/app-node"
import { LayerNode } from "@codeon/util/effect/layer-node"
import { Effect, Layer } from "effect"

// Plain-prompt unit fixtures use virtual directories.
export const promptLocationNode = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      return yield* makeLocationServiceMap(
        (_ref: Location.Ref) =>
          LayerNode.compile(LayerNode.group([PluginHooks.node, Image.node, Skill.node, Plugin.node]), {
            replacements: [
              Bus.node.replace(Layer.succeed(Bus.Service, bus)),
              Plugin.node.replace(Layer.mock(Plugin.Service, { awaitActivation: Effect.void })),
            ],
          }) as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>,
      )
    }),
  ),
  deps: [Bus.node],
})
