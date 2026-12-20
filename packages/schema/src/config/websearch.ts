export * as ConfigWebSearch from "./websearch.js"

import { Schema } from "effect"
import { WebSearch } from "../websearch.js"

export class Info extends Schema.Class<Info>("ConfigWebSearch.Info")({
  provider: Schema.Union([
    Schema.Literals(["auto", "random"]).annotate({
      description:
        "Use providers in a fixed order until one succeeds, then fail over to the next available provider. `random` is kept as a legacy alias for `auto`.",
    }),
    WebSearch.ID,
  ]),
}) {}

export const Selection = Schema.Union([Schema.Literal(false), Info])
export type Selection = typeof Selection.Type
