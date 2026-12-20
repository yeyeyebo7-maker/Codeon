import { Option, Schema } from "effect"

declare const CODEON_VERSION: string
declare const CODEON_CHANNEL: string
declare const CODEON_ARTIFACT: string
declare const CODEON_RELEASE_HIGHLIGHTS: string

const version = typeof CODEON_VERSION === "string" ? CODEON_VERSION : "local"
const channel = typeof CODEON_CHANNEL === "string" ? CODEON_CHANNEL : "local"
const artifact = typeof CODEON_ARTIFACT === "string" ? CODEON_ARTIFACT : "cli"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof CODEON_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(CODEON_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as CODEON_VERSION,
  channel as CODEON_CHANNEL,
  artifact as CODEON_ARTIFACT,
  highlights as CODEON_HIGHLIGHTS,
}
export const CODEON_LOCAL = channel === "local"
