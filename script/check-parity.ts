#!/usr/bin/env bun
/**
 * Source parity gate against the upstream 2.6.4 baseline.
 *
 * Compares normalized source manifests (workspace entries, built-in agents,
 * commands, tools, skills, plugins, providers, and the repository config tree).
 * Only intentional removals/additions are allowed.
 */
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const legacy = ["open", "code"].join("")
const upstreamDir = `${legacy}-dev`
const upstreamRoot = path.resolve(process.env.CODEON_UPSTREAM_DIR?.trim() || path.join(root, "..", "..", upstreamDir, upstreamDir))
const legacyPattern = new RegExp(legacy, "gi")
const normalize = (value: string) => value.replaceAll("\\", "/").replace(legacyPattern, "codeon")

if (!existsSync(upstreamRoot)) {
  console.error(`parity gate: upstream baseline missing: ${upstreamRoot}`)
  console.error("Set CODEON_UPSTREAM_DIR to the upstream 2.6.4 checkout.")
  process.exit(1)
}

function listImmediate(base: string, relative: string): string[] {
  const dir = path.join(base, relative)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) => normalize(entry.name))
    .sort()
}

function listFiles(base: string, relative: string): string[] {
  const dir = path.join(base, relative)
  if (!existsSync(dir)) return []
  const files: string[] = []
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files.push(normalize(path.relative(dir, full)))
    }
  }
  walk(dir)
  return files.sort()
}

type Rule = {
  readonly name: string
  readonly relative: string
  readonly kind: "entries" | "files"
  readonly added?: readonly string[]
  readonly removed?: readonly string[]
}

const rules: Rule[] = [
  { name: "workspace packages", relative: "packages", kind: "entries", added: ["codeon-engine-host", "pty"] },
  { name: "workspace services", relative: "services", kind: "entries" },
  { name: "workspace sdks", relative: "sdks", kind: "entries" },
  { name: "workspace specs", relative: "specs", kind: "entries" },
  { name: "built-in tools", relative: "packages/core/src/tool/plugin", kind: "files" },
  { name: "built-in skills", relative: "packages/core/src/plugin/skill", kind: "files" },
  { name: "built-in commands", relative: "packages/core/src/plugin/command", kind: "files" },
  {
    name: "core providers",
    relative: "packages/core/src/plugin/provider",
    kind: "files",
    removed: ["codeon-artifacts.ts", "codeon-watches.ts", "codeon.ts"],
  },
  {
    name: "AI providers",
    relative: "packages/ai/src/providers",
    kind: "files",
    removed: ["catalog/codeon.json", "codeon.ts", "codeon/decisions.ts", "codeon/speech.ts", "codeon/transcriptions.ts"],
  },
  { name: "API specs", relative: "specs/v2", kind: "files" },
]

let failed = false
const manifest = (base: string, rule: Rule) =>
  rule.kind === "entries" ? listImmediate(base, rule.relative) : listFiles(base, rule.relative)

for (const rule of rules) {
  const baseline = manifest(upstreamRoot, rule)
  const current = manifest(root, rule)
  const baselineSet = new Set(baseline)
  const currentSet = new Set(current)
  const missing = baseline.filter((item) => !currentSet.has(item))
  const extra = current.filter((item) => !baselineSet.has(item))
  const allowedRemoved = new Set(rule.removed ?? [])
  const allowedAdded = new Set(rule.added ?? [])
  const unexpectedMissing = missing.filter((item) => !allowedRemoved.has(item))
  const unexpectedExtra = extra.filter((item) => !allowedAdded.has(item))
  if (unexpectedMissing.length > 0 || unexpectedExtra.length > 0) {
    failed = true
    console.error(`parity gate failed: ${rule.name} (${rule.relative})`)
    if (unexpectedMissing.length > 0) console.error(`  missing: ${unexpectedMissing.join(", ")}`)
    if (unexpectedExtra.length > 0) console.error(`  extra: ${unexpectedExtra.join(", ")}`)
  } else {
    console.log(
      `parity ok: ${rule.name} (${current.length} items${allowedRemoved.size + allowedAdded.size > 0 ? `, ${missing.length} removed / ${extra.length} added allowed` : ""})`,
    )
  }
}

// Repository config tree (.codeon vs the upstream config directory): agents, commands, glossary, plugins, skills.
const configBaseline = listFiles(upstreamRoot, `.${legacy}`)
const configCurrent = listFiles(root, ".codeon")
const configBaselineSet = new Set(configBaseline)
const configCurrentSet = new Set(configCurrent)
const configMissing = configBaseline.filter((item) => !configCurrentSet.has(item))
const configExtra = configCurrent.filter((item) => !configBaselineSet.has(item))
if (configMissing.length > 0 || configExtra.length > 0) {
  failed = true
  console.error("parity gate failed: repository config (.codeon)")
  if (configMissing.length > 0) console.error(`  missing: ${configMissing.join(", ")}`)
  if (configExtra.length > 0) console.error(`  extra: ${configExtra.join(", ")}`)
} else {
  console.log(`parity ok: repository config (.codeon, ${configCurrent.length} items)`)
}
// The desktop app entry is a Codeon addition and has no upstream counterpart.
const appEntries = listImmediate(root, "apps")
const unexpectedApps = appEntries.filter((entry) => entry !== "codeon-desktop")
if (unexpectedApps.length > 0) {
  failed = true
  console.error(`parity gate failed: apps added outside the allowlist: ${unexpectedApps.join(", ")}`)
} else {
  console.log(`parity ok: workspace apps (${appEntries.length} Codeon entries)`)
}

if (failed) process.exit(1)
console.log(`parity gate passed against ${normalize(path.relative(root, upstreamRoot))}`)
