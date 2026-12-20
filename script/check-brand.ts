#!/usr/bin/env bun
/**
 * Fails when the forbidden upstream product token appears in source or release files.
 * License and third-party notice files keep their required copyright text.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const token = ["open", "code"].join("")
const args = new Set(process.argv.slice(2))
const releaseOnly = args.has("--release")
const scanRoot = releaseOnly ? path.join(root, "release", "Codeon") : root
const skipDirs = new Set([".git", "node_modules", ".turbo", "plans", "_archive", ".test-data", ".test-cache", "coverage"])
if (!releaseOnly) {
  skipDirs.add("release")
  skipDirs.add("dist")
}
const allowed = /(^|\/)(LICENSE|THIRD_PARTY_NOTICES\.md)$/

function findFiles(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue
      findFiles(path.join(dir, entry.name), out)
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name))
    }
  }
  return out
}

function isEmbeddedIdentifierFalsePositive(original: Buffer, index: number) {
  const slice = original.subarray(index, index + 8).toString("latin1")
  const next = original[index + 8]
  // Third-party runtimes embed ordinary identifiers such as `openCodes` (Electron)
  // and `noopEncoder` (Drizzle). Neither is a mention of the upstream product name.
  if (slice === ["open", "Code"].join("") && next === 0x73) return true
  if (slice === ["op", "Encode"].join("") && next === 0x72 && original.subarray(index - 2, index).toString("latin1") === "no") return true
  return false
}

function countToken(bytes: Uint8Array, original: Buffer) {
  const needle = Buffer.from(token, "utf8")
  let count = 0
  let start = 0
  const haystack = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  while (start <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, start)
    if (index === -1) break
    if (!isEmbeddedIdentifierFalsePositive(original, index)) count++
    start = index + 1
  }
  return count
}

if (!statSync(scanRoot, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(`brand scan: missing directory ${scanRoot}`)
  process.exit(1)
}

const failures: Array<{ file: string; count: number }> = []
let scanned = 0
for (const file of findFiles(scanRoot)) {
  const relative = path.relative(root, file).split(path.sep).join("/")
  if (allowed.test(relative.replace(/\\/g, "/"))) continue
  const buffer = readFileSync(file)
  const original = Buffer.from(buffer)
  const lower = Buffer.from(buffer)
  for (let i = 0; i < lower.length; i++) {
    const code = lower[i]!
    if (code >= 65 && code <= 90) lower[i] = code + 32
  }
  const count = countToken(lower, original)
  if (count > 0) failures.push({ file: relative, count })
  scanned++
}
if (failures.length > 0) {
  console.error(`brand scan failed: ${failures.length} file(s) contain the forbidden name`)
  for (const failure of failures.slice(0, 50)) console.error(`  ${failure.file}: ${failure.count}`)
  process.exit(1)
}
console.log(`brand scan passed: ${scanned} files checked in ${releaseOnly ? "release/Codeon" : "source"}`)
