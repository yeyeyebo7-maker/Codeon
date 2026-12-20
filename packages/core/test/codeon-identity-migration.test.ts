import { describe, expect, test } from "bun:test"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { EffectDrizzleSqlite } from "@codeon/core/database/drizzle"
import { Effect } from "effect"
import { sql } from "drizzle-orm"
import { DatabaseMigration } from "@codeon/core/database/migration"
import migration from "@codeon/core/database/migration/20261219000000_codeon_identity"
import { Global } from "@codeon/util/global"

const legacy = ["open", "code"].join("")

const run = <A, E>(effect: Effect.Effect<A, E, never>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provideService(Global.Service, Global.make({ data: ".test-data" })),
      Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })),
      Effect.scoped,
    ) as Effect.Effect<A, E, never>,
  )

const makeDb = EffectDrizzleSqlite.makeWithDefaults()

describe("Codeon identity database migration", () => {
  test("rewrites legacy hosted provider and tool names while keeping local and NVIDIA rows", async () => {
    await run(
      Effect.gen(function* () {
        const db = yield* makeDb
        yield* db.run(sql`CREATE TABLE credential (id text PRIMARY KEY, integration_id text)`)
        yield* db.run(sql`CREATE TABLE session_v2 (id text PRIMARY KEY, model text, permission text, metadata text)`)
        yield* db.run(sql`CREATE TABLE session_message (id text PRIMARY KEY, data text)`)
        yield* db.run(sql`CREATE TABLE session_part (id text PRIMARY KEY, data text)`)
        yield* db.run(sql`CREATE TABLE event (id text PRIMARY KEY, data text)`)
        yield* db.run(sql`CREATE TABLE kv (key text PRIMARY KEY, value text)`)

        const hostedModel = JSON.stringify({ providerID: legacy, id: "big-pickle", variant: null })
        const localModel = JSON.stringify({ providerID: "custom-codeon-local", id: "Qwen3.5-0.8B", variant: "none" })
        const nvidiaModel = JSON.stringify({ providerID: "nvidia", id: "qwen/qwen4-35b-a3b", variant: null })
        yield* db.run(sql`INSERT INTO credential (id, integration_id) VALUES ('cred_hosted', ${legacy}), ('cred_nvidia', 'nvidia')`)
        yield* db.run(
          sql`INSERT INTO session_v2 (id, model, permission, metadata) VALUES
            ('local', ${localModel}, '[]', '{}'),
            ('nvidia', ${nvidiaModel}, '[]', '{}'),
            ('hosted', ${hostedModel}, ${JSON.stringify([{ action: `${legacy}_session_move`, resource: "*", effect: "allow" }])}, ${JSON.stringify({ tool: `${legacy}_read` })})`,
        )
        yield* db.run(
          sql`INSERT INTO session_message (id, data) VALUES
            ('local_msg', ${JSON.stringify({ providerID: "custom-codeon-local", tool: "codeon_read" })}),
            ('hosted_msg', ${JSON.stringify({ providerID: legacy, tool: `${legacy}_read` })})`,
        )
        yield* db.run(
          sql`INSERT INTO session_part (id, data) VALUES
            ('local_part', ${JSON.stringify({ type: "tool", tool: "codeon_edit" })}),
            ('hosted_part', ${JSON.stringify({ type: "tool", tool: `${legacy}_edit` })})`,
        )
        yield* db.run(
          sql`INSERT INTO event (id, data) VALUES
            ('local_event', ${JSON.stringify({ providerID: "nvidia" })}),
            ('hosted_event', ${JSON.stringify({ providerID: legacy, tool: `${legacy}_websearch` })})`,
        )
        yield* db.run(
          sql`INSERT INTO kv (key, value) VALUES
            ('websearch:provider', ${JSON.stringify(legacy)}),
            ('local:setting', ${JSON.stringify("keep")})`,
        )

        yield* DatabaseMigration.applyOnly(db, [migration])

        expect(yield* db.all(sql`SELECT id FROM credential ORDER BY id`)).toEqual([{ id: "cred_nvidia" }])
        expect(yield* db.get(sql`SELECT model FROM session_v2 WHERE id = 'local'`)).toEqual({ model: localModel })
        expect(yield* db.get(sql`SELECT model, permission, metadata FROM session_v2 WHERE id = 'nvidia'`)).toEqual({
          model: nvidiaModel,
          permission: "[]",
          metadata: "{}",
        })
        const hostedSession = yield* db.get<{ model: string; permission: string; metadata: string }>(
          sql`SELECT model, permission, metadata FROM session_v2 WHERE id = 'hosted'`,
        )
        expect(JSON.parse(hostedSession!.model)).toMatchObject({ providerID: "removed", id: "big-pickle" })
        expect(hostedSession!.permission).toContain("codeon_session_move")
        expect(hostedSession!.permission).not.toContain(legacy)
        expect(hostedSession!.metadata).toContain("codeon_read")
        expect(hostedSession!.metadata).not.toContain(legacy)

        expect(yield* db.get(sql`SELECT data FROM session_message WHERE id = 'local_msg'`)).toEqual({
          data: JSON.stringify({ providerID: "custom-codeon-local", tool: "codeon_read" }),
        })
        const hostedMessage = yield* db.get<{ data: string }>(sql`SELECT data FROM session_message WHERE id = 'hosted_msg'`)
        expect(JSON.parse(hostedMessage!.data)).toMatchObject({ providerID: "removed", tool: "codeon_read" })
        expect(hostedMessage!.data).not.toContain(legacy)

        const hostedPart = yield* db.get<{ data: string }>(sql`SELECT data FROM session_part WHERE id = 'hosted_part'`)
        expect(JSON.parse(hostedPart!.data)).toMatchObject({ tool: "codeon_edit" })
        expect(hostedPart!.data).not.toContain(legacy)

        expect(yield* db.get(sql`SELECT data FROM event WHERE id = 'local_event'`)).toEqual({
          data: JSON.stringify({ providerID: "nvidia" }),
        })
        const hostedEvent = yield* db.get<{ data: string }>(sql`SELECT data FROM event WHERE id = 'hosted_event'`)
        expect(JSON.parse(hostedEvent!.data)).toMatchObject({ providerID: "removed", tool: "codeon_websearch" })
        expect(hostedEvent!.data).not.toContain(legacy)

        expect(yield* db.get(sql`SELECT value FROM kv WHERE key = 'websearch:provider'`)).toEqual({ value: '"auto"' })
        expect(yield* db.get(sql`SELECT value FROM kv WHERE key = 'local:setting'`)).toEqual({ value: '"keep"' })

        // A second run records the migration once and leaves values unchanged.
        yield* DatabaseMigration.applyOnly(db, [migration])
        expect(yield* db.get(sql`SELECT model FROM session_v2 WHERE id = 'hosted'`)).toEqual({ model: hostedSession!.model })
        expect(yield* db.get(sql`SELECT count(*) AS count FROM credential`)).toEqual({ count: 1 })
      }),
    )
  })
})
