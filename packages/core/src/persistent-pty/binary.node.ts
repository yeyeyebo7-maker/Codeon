export const available = true

export async function resolveBinary() {
  return process.env.CODEON_PTY_BIN || "codeon-pty"
}
