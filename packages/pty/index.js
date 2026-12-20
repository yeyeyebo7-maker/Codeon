import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const directory = path.dirname(fileURLToPath(import.meta.url))
const executable = process.platform === "win32" ? "codeon-pty.exe" : "codeon-pty"
const candidate = path.join(directory, "bin", executable)

export const binaryPath = existsSync(candidate) ? candidate : undefined
