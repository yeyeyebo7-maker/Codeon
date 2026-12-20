import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Glob } from "bun"
import { desktopInstall, docsInstalls, installs, sdkInstalls } from "../src/lib/install-commands"

// The site shows Codeon 2. These names install Codeon 1 (see src/lib/install-commands.ts):
// the codeon-ai npm package, the unversioned install script, the tap's codeon formula and the
// codeon-bin AUR package. Scoped @codeon-ai/... packages are code samples, not installs.
const v1 = [
  { name: "the codeon-ai npm package", pattern: /(?<![@\w/-])codeon-ai(?![\w/-])/ },
  { name: "the Codeon 1 install script", pattern: /codeon\.ai\/install\b/ },
  { name: "the tap's Codeon 1 formula", pattern: /anomalyco\/tap\/codeon(?![\w-])/ },
  { name: "the codeon-bin AUR package", pattern: /\bcodeon-bin\b/ },
  { name: "the AUR codeon package", pattern: /\b(paru|yay|pacman) -S codeon(?![\w-])/ },
]

const app = path.join(import.meta.dir, "..")
// Site copy and the sources of every generated text file (llms.txt, llms-full.txt, the .md pages,
// the view-source comment, voice answers). Not .output: a stale build would fail the test.
const roots = ["src", "public", "script"]
const text = /\.(tsx?|jsx?|css|md|mdx|txt|json|html|xml|webmanifest)$/
// Stored GitHub data (script/github-snapshot.ts): past release notes may name Codeon 1 packages
// as history, not as an install command. The V1 docs are Codeon 1's, so they install it.
const exempt = (file: string) => file === "src/lib/github-snapshot.json" || file.startsWith("src/docs/v1/")
// `codeon-ai` is also the Rust crate on crates.io (packages/ai-rs). Allow crate mentions in the
// @codeon/ai docs and explicit Rust/Cargo lines while still blocking V1 npm/CLI installs.
const rustCrate = (file: string, line: string) =>
  file.startsWith("src/docs/content/build/ai/") ||
  /(?:cargo add codeon-ai|codeon-ai\s*=|(?:crates\.io\/crates|docs\.rs)\/codeon-ai|@codeon\/ai and codeon-ai)/.test(
    line,
  )

async function files() {
  const found = await Promise.all(
    roots.map((root) =>
      Array.fromAsync(new Glob(`${root}/**/*`).scan({ cwd: app, onlyFiles: true, dot: true })).then(
        (files) => files.map((file) => file.replaceAll("\\", "/")),
        () => [],
      ),
    ),
  )
  return found.flat().filter((file) => text.test(file) && !exempt(file) && !file.includes("node_modules"))
}

describe("install commands", () => {
  test("every command installs Codeon 2", () => {
    const commands = [
      ...installs.map((item) => item.command),
      ...docsInstalls.map((item) => item.code),
      ...sdkInstalls.map((item) => item.command),
      desktopInstall.command,
    ]
    commands.forEach((command) => v1.forEach((item) => expect(command).not.toMatch(item.pattern)))
    expect(installs.map((item) => item.command)).toEqual([
      "curl -fsSL https://codeon.ai/v2/install | bash",
      "npm install -g @codeon/cli",
      "bun install -g --trust @codeon/cli",
      "brew install anomalyco/tap/codeon-v2",
      "paru -S codeon-beta",
    ])
  })

  test("site copy and generated text name no Codeon 1 install", async () => {
    const list = await files()
    expect(list.length).toBeGreaterThan(100)
    const hits = (
      await Promise.all(
        list.map(async (file) =>
          (await Bun.file(path.join(app, file)).text()).split("\n").flatMap((line, index) =>
            // Comments may name the Codeon 1 packages to explain why the site doesn't.
            /^\s*(\/\/|\*|\/\*)/.test(line)
              ? []
              : v1
                  .filter(
                    (item) =>
                      item.pattern.test(line) &&
                      !(item.name === "the codeon-ai npm package" && rustCrate(file, line)),
                  )
                  .map((item) => `${file}:${index + 1} ${item.name}`),
          ),
        ),
      )
    ).flat()
    expect(hits).toEqual([])
  })
})
