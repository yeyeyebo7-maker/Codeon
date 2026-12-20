import type { CodeonEvent } from "@codeon/client"
import { useClient } from "./client"

type EventMetadata = {
  directory: string | undefined
}
type CodeonEventMap = { [Type in CodeonEvent["type"]]: Extract<CodeonEvent, { type: Type }> }

export function useEvent() {
  const client = useClient()

  function subscribe(handler: (event: CodeonEvent, metadata: EventMetadata) => void) {
    return client.event.listen(({ details }) => {
      if (details.type === "server.connected") return
      handler(details, { directory: details.location?.directory })
    })
  }

  function on<T extends CodeonEvent["type"]>(
    type: T,
    handler: (event: CodeonEventMap[T], metadata: EventMetadata) => void,
  ) {
    return client.event.on(type, (event) => {
      handler(event, { directory: event.location?.directory })
    })
  }

  return {
    subscribe,
    on,
  }
}
