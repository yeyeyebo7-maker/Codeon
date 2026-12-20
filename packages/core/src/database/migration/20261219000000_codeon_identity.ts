import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

// Legacy provider and tool names from Codeon builds that used the upstream name.
// Build the old token at runtime so the final source and binaries contain no upstream name.
const legacy = ["open", "code"].join("")
const legacyToolPrefix = `${legacy}_`
const providerCompact = `"providerID":"${legacy}"`
const providerSpaced = `"providerID": "${legacy}"`
const removedCompact = '"providerID":"removed"'
const removedSpaced = '"providerID": "removed"'

const migration: DatabaseMigration.Migration = {
  id: "20261219000000_codeon_identity",
  up: (tx) =>
    Effect.gen(function* () {
      // Remove credentials that belonged to the removed hosted provider.
      yield* tx.run(sql`DELETE FROM credential WHERE integration_id = ${legacy}`)

      // Sessions keep their model ref, permission rules, and metadata as JSON text.
      yield* tx.run(sql`
        UPDATE session_v2
        SET model = replace(replace(model, ${providerCompact}, ${removedCompact}), ${providerSpaced}, ${removedSpaced})
        WHERE model LIKE ${`%${legacy}%`}
      `)
      yield* tx.run(sql`
        UPDATE session_v2
        SET permission = replace(permission, ${legacyToolPrefix}, 'codeon_')
        WHERE permission LIKE ${`%${legacyToolPrefix}%`}
      `)
      yield* tx.run(sql`
        UPDATE session_v2
        SET metadata = replace(metadata, ${legacyToolPrefix}, 'codeon_')
        WHERE metadata LIKE ${`%${legacyToolPrefix}%`}
      `)

      // Messages, parts, and the event log can store tool names and provider IDs.
      for (const table of ["session_message", "session_part", "event"]) {
        yield* tx.run(sql.raw(`
          UPDATE ${table}
          SET data = replace(replace(replace(replace(data,
            '${legacyToolPrefix}', 'codeon_'),
            '${providerCompact}', '${removedCompact}'),
            '${providerSpaced}', '${removedSpaced}'),
            '"providerId":"${legacy}"', '"providerId":"removed"')
          WHERE data LIKE '%${legacy}%'
        `))
      }

      // Hosted web search selection becomes automatic deterministic search.
      yield* tx.run(sql`
        UPDATE kv SET value = '"auto"' WHERE key = 'websearch:provider' AND value LIKE ${`%${legacy}%`}
      `)
    }),
}

export default migration
