export * as UsageLimits from "./usage-limits.js"

import { UsageLimits } from "@codeon/schema/usage-limits"
import { makeLocationNode } from "@codeon/util/effect/app-node"
import { Context, Effect, Layer, Schema } from "effect"

export const Info = UsageLimits.Info
export type Info = UsageLimits.Info

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("UsageLimits.UnavailableError", {
  message: Schema.String,
}) {}

export interface Interface {
  /** Codeon has no hosted workspace, so there are no usage limits to show. */
  readonly get: () => Effect.Effect<Info | undefined, UnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("@codeon/UsageLimits") {}

export const layer = Layer.succeed(Service, Service.of({ get: () => Effect.succeed(undefined) }))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [],
})
