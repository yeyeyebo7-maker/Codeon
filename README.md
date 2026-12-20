# Codeon

Codeon is a desktop AI coding agent for Windows. It combines a local engine, your choice of AI models, and a focused workspace for building software with AI assistance.

## Capabilities

- **Multiple providers:** Connect hosted AI providers or OpenAI-compatible endpoints.
- **Local models:** Run GGUF models locally with a llama.cpp-compatible server on your own hardware.
- **Project workspaces:** Open projects, keep chats organized, and continue work across sessions.
- **Agent tools:** Read and edit files, run shell commands, search code, and manage background jobs with permission controls.
- **Web research:** Search the web and read pages with a Parallel API key configured when a task needs current information.
- **Desktop experience:** A native Windows app with appearance settings, attachments, and model selection.

## Download

Download `Codeon-win32-x64.zip` from the latest [GitHub Release](../../releases/latest), extract it, and run `Codeon.exe`.

By default, Codeon stores its settings, chats, and local model data in `%APPDATA%\Codeon`.

## Build from source

Requirements: Windows, Bun 1.4.4, and Git.

```bash
bun install
bun run build:engine:exe
bun run --cwd apps/codeon-desktop build
bun run --cwd apps/codeon-desktop package
```

The packaged app is written to `release/Codeon/Codeon.exe`.

## Development

```bash
bun run dev:desktop
bun run typecheck:desktop
```

- `apps/codeon-desktop` contains the desktop app.
- `packages/codeon-engine-host` contains the local engine host.

## License

MIT
