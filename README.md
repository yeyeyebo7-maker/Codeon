# Codeon

Codeon is a Windows desktop coding agent. It uses a local engine and your chosen AI models.

## Download and install

Download `Codeon-win32-x64.zip` from the latest [GitHub Release](../../releases/latest).
Extract the zip and run `Codeon.exe`.

Codeon checks GitHub Releases each time it starts.

- If a newer release exists, Codeon downloads it, verifies the checksum, installs it, and restarts into the new version.
- If no newer release exists, Codeon opens normally.
- If GitHub is offline or the update fails, Codeon opens the current version. The error is written to `%APPDATA%\Codeon\logs\updater.log`.

Your settings, chats, and local model list stay in `%APPDATA%\Codeon`.
Updates replace only the application folder.

`CODEON_SKIP_UPDATE=1` skips the update check for one launch.

## Publish an update

Pushing to `main`, `master`, or `dev` runs the `Codeon Release` workflow.
The workflow builds the Windows app and publishes a new GitHub Release with `Codeon-win32-x64.zip` and its SHA-256 checksum.

Each run gets a new patch version from the workflow run number. To change the major or minor version, edit `apps/codeon-desktop/package.json`.
Installed apps will install the release on their next launch.

The workflow builds with the repository that runs it, so no repository name needs to be hard-coded when you fork or rename the repo.
A local build uses `yeyeyebo7-maker/Codeon` unless `CODEON_UPDATE_REPO=owner/repo` is set.
The GitHub repository and its releases must be public so the app can check for updates without a token.

## Build locally

Requirements: Windows, Bun 1.4.4, and the project dependencies.

```bash
bun install
bun run build:engine:exe
bun run --cwd apps/codeon-desktop build
bun run --cwd apps/codeon-desktop package
```

The packaged app is written to `release/Codeon/Codeon.exe`.

To set the packaged version or update repository:

```bash
CODEON_VERSION=0.1.5 CODEON_UPDATE_REPO=owner/Codeon bun run --cwd apps/codeon-desktop package
```

## Development

```bash
bun run dev:desktop
bun run typecheck:desktop
```

The desktop source is in `apps/codeon-desktop`. The engine host is in `packages/codeon-engine-host`.
