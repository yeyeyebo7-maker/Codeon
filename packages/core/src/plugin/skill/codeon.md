# Codeon

Codeon is an AI coding agent that runs on the local computer. It reads and edits files, runs commands, searches the web, uses skills and tools, and connects to providers or local GGUF models. Use this skill for questions about Codeon itself: configuration, tools, agents, skills, commands, providers, MCP servers, permissions, API access, and troubleshooting.

## Configuration

- Project configuration lives in `.codeon/codeon.jsonc` or `.codeon/codeon.json`.
- User configuration lives in the Codeon app data folder. On Windows this is `%APPDATA%\Codeon\engine\config\codeon.json`. On Linux and macOS it is under the Codeon config directory.
- Project instructions can be placed in `.codeon/instructions.md`, `AGENTS.md`, or `CLAUDE.md`.
- Project skills live in `.codeon/skills/<name>/SKILL.md`. User skills live in the Codeon `skills` folder, `~/.agents/skills`, or `~/.claude/skills`.
- Environment variables for Codeon use the `CODEON_` prefix, for example `CODEON_CONFIG_DIR`, `CODEON_DB`, and `CODEON_PTY_BIN`.

## Tools

Core coding tools are `read`, `write`, `edit`, `patch`, `glob`, `grep`, `shell`, `shell` session tools, `websearch`, `webfetch`, `skill`, `question`, `todowrite`, and `subagent`. Codeon session tools are under the `codeon` namespace. Use a skill when its description matches the user's task.

## Providers and models

- Local GGUF models run through the built-in Local Models provider (`custom-codeon-local`) and llama.cpp.
- Cloud providers and OpenAI-compatible gateways use API keys or sign-in connections from Settings.
- Providers are configured under `providers` in `codeon.json` with `package`, `settings`, and `models`.
- Local models get a smaller tool set when they are small (under about 4B parameters). A 4B or larger model gives more reliable tool and web results.

## Permissions and safety

- Permission rules use actions such as `read`, `edit`, `shell`, `websearch`, `webfetch`, `skill`, and `task`.
- Ask the user before destructive commands. Never invent credentials or URLs.
- Codeon has no desktop screenshot or desktop control tool in this build.

## Commands and agents

- Commands are Markdown files in `.codeon/command/` or the Codeon commands folder.
- Agents are Markdown files in `.codeon/agent/` or the Codeon agents folder. Built-in agents include `build`, `plan`, `explore`, `researcher`, `auditor`, and `worker`.

## MCP servers

MCP servers are configured under `mcp` in `codeon.json`. Each entry names the command or URL and optional environment variables.

## [API]

The local Codeon API reference is available when the API flag is enabled. Use the `codeon` API endpoints to list sessions, send prompts, read models, and manage permissions.

## [Client]

The SDK client is installed as the `@codeon/sdk` package. Use it to create a Codeon client against the local server. Read the repository `README.md` for setup steps and local usage.
