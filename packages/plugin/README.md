# `@codeon/plugin`

Authoring interfaces and runtime loader support for Codeon V2 plugins:

- `@codeon/plugin` — [Promise plugin API](./src/README.md)
- `@codeon/plugin/effect` — [Effect plugin API](./src/effect/README.md)
- `@codeon/plugin/rpc` — portable RPC contract definitions
- `@codeon/plugin/tui` — terminal UI plugin API
- `@codeon/plugin/gui-experimental/*` — generated Psychoscript authoring declarations (`codeon.d.ts`, `types/plugin.d.ts`, `types/ui.d.ts`), `tsconfig.json`, and `plugin.schema.json` for Codeon Desktop GUI plugins

## Desktop GUI Editor Types And Schema (`@codeon/plugin/gui-experimental/*`)

Codeon Desktop loads Psychoscript GUI plugins described by a `plugin.toml` manifest. To get TypeScript/JavaScript IntelliSense and TOML validation inside a Psychoscript plugin folder (for example, a `gui/` subfolder inside a hybrid package) without affecting ESM `@codeon/plugin` server/TUI imports, add a scoped `tsconfig.json` in that folder:

```json
// gui/tsconfig.json
{
  "extends": "@codeon/plugin/gui-experimental/tsconfig.json"
}
```

In `plugin.toml`, point `#:schema` at the bundled JSON schema for editor completion and validation:

```toml
#:schema ../node_modules/@codeon/plugin/gui-experimental/plugin.schema.json
id = "my-plugin"
name = "My Plugin"
version = "0.1.0"
contract = "1.22"
```

> Note: `@codeon/plugin/gui-experimental/*` ships editor declarations, `tsconfig.json`, and `plugin.schema.json` (copied from `packages/desktop/plugins/` during `build` and `pack` so the monorepo keeps a single generated source of truth). Export `./gui-experimental` pointing directly at `plugin.toml` on Codeon Desktop (no dual export).

## Packaging And Runtime `effect`

When the Codeon CLI loads server or TUI plugins, it resolves imports of `effect`, exported `effect/*` subpaths, and `@codeon/plugin` entrypoints (including imports from dependencies inside a plugin's `node_modules`) to the host's runtime module instances so fibers, loggers, and `Schema` parsers share one copy.

- Declare `"effect": "^4.0.0"` as a `peerDependency` (and `devDependency` for local type-checking and testing) rather than a bundled runtime dependency.
- Do not bundle `effect` into published plugin files; if you build with a bundler, keep `effect` and `effect/*` external. Two copies of `effect` do not share fiber, logger, or `Schema` internals.
- Plugins and their `node_modules` dependencies always receive Codeon's host `effect` instance. Use `effect` APIs and module paths compatible with the Codeon release you target; dependencies built on another `effect` major (such as Effect 3) are not supported.
- Only public `effect` subpaths are provided. A plugin that imports one of Effect's private `internal` modules fails to load with an error naming the path.
- The compiled Codeon binary does not include the Scalar and Swagger UI assets used by Effect's HTTP API docs pages; serving those pages from a plugin shows a notice instead.
