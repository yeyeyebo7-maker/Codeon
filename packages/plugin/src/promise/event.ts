import type { CodeonEvent } from "@codeon/client"
import type { SelectedEvent, SubscribeOptions } from "@codeon/client/promise/api"

// Space events go only to event stream subscribers of their space, never to plugins.
type EventType = Exclude<CodeonEvent["type"], "server.connected" | `experimental.space.${string}`>

export interface EventDomain {
  readonly subscribe: <Type extends EventType = EventType>(
    options?: SubscribeOptions<Type>,
  ) => AsyncIterable<SelectedEvent<CodeonEvent, Type>>
}
