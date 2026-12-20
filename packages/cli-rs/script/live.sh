#!/bin/sh
# Runs codeon-native against the elected codeon background service, as the root `dev:live` does for the
# TypeScript TUI: the dev storage channel, the service's URL, and its private password.
#
# Usage: script/live.sh [codeon-native arguments...]
set -eu

rs=$(cd "$(dirname "$0")/.." && pwd)
server=$(codeon service status)
CODEON_PASSWORD=$(codeon service get password)
CODEON_TUI_CHANNEL=dev
export CODEON_PASSWORD CODEON_TUI_CHANNEL
# Builds from the workspace so cargo reads .cargo/config.toml, then runs in the caller's directory.
(cd "$rs" && cargo build --quiet --bin codeon-native)
exec "$rs/target/debug/codeon-native" "$@" --server "$server"
