import { expect, test } from "bun:test"
import { Env } from "../src/env"

test("session environment omits server credentials", () => {
  const previousPassword = process.env.CODEON_PASSWORD
  const previousLegacyPassword = process.env.CODEON_SERVER_PASSWORD
  const previousValue = process.env.CODEON_SESSION_ENV_TEST
  process.env.CODEON_PASSWORD = "password"
  process.env.CODEON_SERVER_PASSWORD = "legacy"
  process.env.CODEON_SESSION_ENV_TEST = "included"

  const environment = Env.session()

  if (previousPassword === undefined) delete process.env.CODEON_PASSWORD
  else process.env.CODEON_PASSWORD = previousPassword
  if (previousLegacyPassword === undefined) delete process.env.CODEON_SERVER_PASSWORD
  else process.env.CODEON_SERVER_PASSWORD = previousLegacyPassword
  if (previousValue === undefined) delete process.env.CODEON_SESSION_ENV_TEST
  else process.env.CODEON_SESSION_ENV_TEST = previousValue

  expect(environment.CODEON_PASSWORD).toBeUndefined()
  expect(environment.CODEON_SERVER_PASSWORD).toBeUndefined()
  expect(environment.CODEON_SESSION_ENV_TEST).toBe("included")
})
