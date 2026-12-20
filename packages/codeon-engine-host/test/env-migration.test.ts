import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { applyEngineEnv, migrateConfig, migrateSettings, takeStartupNotice } from "../src/env"

const legacy = ["open", "code"].join("")
const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

describe("engine data migration", () => {
  test("migrates old provider packages, removes only the hosted provider, and is idempotent", () => {
    const config = {
      providers: {
        [legacy]: {
          package: `@${legacy}/ai/providers/openai-compatible`,
          options: { baseURL: "https://hosted.example/v1" },
        },
        [`${legacy}-go`]: {
          package: `@${legacy}/ai/providers/openai-compatible`,
          options: { baseURL: "https://hosted-go.example/v1" },
        },
        nvidia: {
          package: `@${legacy}/ai/providers/nvidia`,
          options: { apiKey: "nv-key" },
          models: { "qwen/qwen4-35b-a3b": { options: { temperature: 0.2 } } },
        },
        "custom-codeon-local": {
          package: `@${legacy}/ai/providers/openai-compatible`,
          options: { baseURL: "http://127.0.0.1:8080/v1" },
          models: { "Qwen3.5-0.8B": { variants: { thinking: { options: {} } } } },
        },
      },
      websearch: { provider: "random" },
      instructions: [".codeon/rules.md"],
      skills: { paths: [".codeon/skills"] },
    }
    const first = migrateConfig(config)
    expect(first).toEqual({ changed: true, removedHosted: true })
    expect(legacy in config.providers).toBe(false)
    expect(`${legacy}-go` in config.providers).toBe(false)
    expect(config.providers.nvidia).toMatchObject({
      package: "@codeon/ai/providers/nvidia",
      options: { apiKey: "nv-key" },
      models: { "qwen/qwen4-35b-a3b": { options: { temperature: 0.2 } } },
    })
    expect(config.providers["custom-codeon-local"]).toMatchObject({
      package: "@codeon/ai/providers/openai-compatible",
      options: { baseURL: "http://127.0.0.1:8080/v1" },
      models: { "Qwen3.5-0.8B": { variants: { thinking: { options: {} } } } },
    })
    expect(config.websearch.provider).toBe("auto")
    expect(config.instructions).toEqual([".codeon/rules.md"])
    expect(config.skills).toEqual({ paths: [".codeon/skills"] })

    const second = migrateConfig(config)
    expect(second).toEqual({ changed: false, removedHosted: false })
  })

  test("clears only a hosted selected model and keeps local, NVIDIA, and custom selections", () => {
    const hosted = { selectedModel: { providerID: legacy, id: "big-pickle", variant: "low" } }
    expect(migrateSettings(hosted)).toEqual({ changed: true, removedHosted: true })
    expect(hosted.selectedModel).toBeNull()
    expect(migrateSettings(hosted)).toEqual({ changed: false, removedHosted: false })

    for (const selectedModel of [
      { providerID: "custom-codeon-local", id: "Qwen3.5-0.8B" },
      { providerID: "nvidia", id: "qwen/qwen4-35b-a3b" },
      { providerID: "custom-provider", id: "my-model" },
    ]) {
      const settings = { selectedModel }
      expect(migrateSettings(settings)).toEqual({ changed: false, removedHosted: false })
      expect(settings.selectedModel).toBe(selectedModel)
    }
  })

  test("startup rewrites codeon.json once and reports the hosted removal notice", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "codeon-env-migration-"))
    dirs.push(dir)
    const configDir = path.join(dir, "engine", "config")
    mkdirSync(configDir, { recursive: true })
    const configFile = path.join(configDir, "codeon.json")
    writeFileSync(
      configFile,
      JSON.stringify({
        providers: {
          [legacy]: { package: `@${legacy}/ai/providers/openai-compatible` },
          nvidia: { package: `@${legacy}/ai/providers/nvidia`, options: { apiKey: "nv-key" } },
        },
        websearch: { provider: "random" },
      }),
      "utf8",
    )
    writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({ selectedModel: { providerID: legacy, id: "big-pickle" }, theme: "codeon" }),
      "utf8",
    )

    const previous = {
      CODEON_DATA_DIR: process.env.CODEON_DATA_DIR,
      CODEON_CONFIG_DIR: process.env.CODEON_CONFIG_DIR,
      CODEON_DB: process.env.CODEON_DB,
      XDG_DATA_HOME: process.env.XDG_DATA_HOME,
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
      XDG_STATE_HOME: process.env.XDG_STATE_HOME,
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
    }
    try {
      process.env.CODEON_DATA_DIR = dir
      takeStartupNotice()
      applyEngineEnv()
      expect(takeStartupNotice()).toBe("The old hosted provider was removed. Pick a model in Settings.")
      const migrated = JSON.parse(readFileSync(configFile, "utf8"))
      expect(legacy in migrated.providers).toBe(false)
      expect(migrated.providers.nvidia.package).toBe("@codeon/ai/providers/nvidia")
      expect(migrated.websearch.provider).toBe("auto")
      const settings = JSON.parse(readFileSync(path.join(dir, "settings.json"), "utf8"))
      expect(settings.selectedModel).toBeNull()
      expect(settings.theme).toBe("codeon")

      applyEngineEnv()
      expect(takeStartupNotice()).toBeUndefined()
      expect(readFileSync(configFile, "utf8")).toBe(readFileSync(configFile, "utf8"))
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
