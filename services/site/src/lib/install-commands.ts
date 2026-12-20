// Every Codeon install command the site shows: the home install row, the Terminal, Mini and SDK
// pages, the docs, llms.txt, the view-source comment, voice answers and the console API.
// Checked on 5 Nov 2026 against the release workflow on origin/dev (.github/release/publish-npm.sh,
// publish-homebrew.sh, publish-aur.sh, the repo's install script) and the live registries, where each
// one installed Codeon 2.2.5:
// - npm: @codeon/cli, dist-tag latest = 2.2.5. Its postinstall links the platform binary, so Bun
//   needs --trust and pnpm needs --allow-build. mise resolves `codeon` to npm:@codeon/cli.
// - https://codeon.ai/v2/install reads codeon.ai/update/api/latest/cli/npm (@codeon/cli 2.2.5).
// - Homebrew: anomalyco/tap/codeon-v2 = 2.2.5. AUR: codeon-beta = 2.2.5-1.
// Codeon 1 still lives under the old names: the codeon-ai npm package (1.19.5),
// https://codeon.ai/install, anomalyco/tap/codeon (1.19.5) and the codeon-bin AUR package
// (1.19.5). test/install-commands.test.ts keeps them out of the site.

/** The home install row, the Terminal and Mini pages, llms.txt, the console API and the view-source comment. */
export const installs = [
  { id: "curl", name: "Script", command: "curl -fsSL https://codeon.ai/v2/install | bash" },
  { id: "npm", name: "npm", command: "npm install -g @codeon/cli" },
  { id: "bun", name: "Bun", command: "bun install -g --trust @codeon/cli" },
  { id: "brew", name: "Homebrew", command: "brew install anomalyco/tap/codeon-v2" },
  { id: "paru", name: "AUR", command: "paru -S codeon-beta" },
] as const

/** The docs intro's install tabs: every channel that installs Codeon 2. */
export const docsInstalls = [
  { label: "curl", code: installs[0].command },
  { label: "homebrew", code: installs[3].command },
  { label: "npm", code: installs[1].command },
  { label: "bun", code: installs[2].command },
  { label: "pnpm", code: "pnpm add -g --allow-build=@codeon/cli @codeon/cli" },
  { label: "yarn", code: "yarn global add @codeon/cli" },
  { label: "vite+", code: "vp install -g @codeon/cli" },
  { label: "aur", code: installs[4].command },
  { label: "mise", code: "mise use -g codeon" },
]

/** The v2 SDK (@codeon/sdk, dist-tag latest = 2.2.5). */
export const sdkInstalls = [
  { id: "npm", command: "npm i @codeon/sdk" },
  { id: "bun", command: "bun add @codeon/sdk" },
] as const

/** @codeon/ai and codeon-ai (Rust) install commands. */
export const aiInstalls = [
  { id: "bun", command: "bun add @codeon/ai" },
  { id: "npm", command: "npm i @codeon/ai" },
  { id: "cargo", command: "cargo add codeon-ai" },
] as const

/** The desktop app's Homebrew cask (codeon-desktop = 2.2.5). */
export const desktopInstall = { id: "cask", command: "brew install --cask codeon-desktop" }
