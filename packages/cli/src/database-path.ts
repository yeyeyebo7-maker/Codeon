import path from "node:path"
import { CODEON_CHANNEL } from "./version"

export function databasePath(data: string) {
  const filename =
    process.env.CODEON_DB ??
    (["latest", "dev", "beta", "next", "prod"].includes(CODEON_CHANNEL) ||
    process.env.CODEON_DISABLE_CHANNEL_DB === "1" ||
    process.env.CODEON_DISABLE_CHANNEL_DB === "true"
      ? "codeon.db"
      : `codeon-${CODEON_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
  return filename === ":memory:" ? filename : path.resolve(data, filename)
}
