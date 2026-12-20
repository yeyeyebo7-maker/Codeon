import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { OptimizePlugin } from "@codeon/core/plugin/optimize"
import { Provider } from "@codeon/core/provider"
import { isLocalModel, isSmallLocalModel, modelTools } from "@codeon/core/tool/model-policy"
import { Model } from "@codeon/schema/model"

const localModel = Model.Info.default(
  Provider.ID.make("custom-codeon-local"),
  Model.ID.make("Qwen2.5-1.5B-Instruct-Q4_K_M"),
)
const bigLocalModel = Model.Info.default(Provider.ID.make("custom-codeon-local"), Model.ID.make("Llama-3.1-8B-Instruct-Q4_K_M"))
const remoteModel = Model.Info.default(Provider.ID.make("nvidia"), Model.ID.make("qwen/qwen4-35b-a3b"))

describe("local model policy", () => {
  test("detects local and small local models from catalog metadata or file name", () => {
    expect(isLocalModel(localModel)).toBe(true)
    expect(isLocalModel({ providerID: "ollama" })).toBe(true)
    expect(isLocalModel({ providerID: "custom-local", local: true })).toBe(true)
    expect(isLocalModel(remoteModel)).toBe(false)
    expect(isLocalModel({ providerID: "custom-acme" })).toBe(false)
    expect(isLocalModel({ providerID: "custom-acme", id: "Qwen2.5-1.5B-Q4_K_M" })).toBe(false)
    expect(isLocalModel({ providerID: "custom-acme", local: true })).toBe(true)

    expect(isSmallLocalModel(localModel)).toBe(true)
    expect(isSmallLocalModel(bigLocalModel)).toBe(false)
    expect(isSmallLocalModel({ providerID: "custom-codeon-local", paramsB: 0.8 })).toBe(true)
    expect(isSmallLocalModel({ providerID: "custom-codeon-local", paramsB: 4 })).toBe(false)
    expect(isSmallLocalModel(remoteModel)).toBe(false)
  })

  test("hides heavy optional tools for small local models but keeps core tools and websearch", () => {
    const small = modelTools({ model: localModel, websearch: true, fullCodeMode: false })
    for (const name of ["artifact_create", "generate_image", "generate_video", "subagent", "worktree_create"]) {
      expect(small.hidden.has(name)).toBe(true)
    }
    for (const name of ["read", "edit", "write", "shell", "websearch", "skill", "codeon_session_move"]) {
      expect(small.hidden.has(name)).toBe(false)
    }
    const big = modelTools({ model: bigLocalModel, websearch: true, fullCodeMode: false })
    expect(big.hidden.has("subagent")).toBe(false)
    expect(big.hidden.has("generate_image")).toBe(false)
    const remote = modelTools({ model: remoteModel, websearch: true, fullCodeMode: false })
    expect(remote.hidden.has("subagent")).toBe(false)
  })

  test("appends local model prompt guidance only for local models", () => {
    const base = "Base prompt"
    const localPrompt = OptimizePlugin.apply(base, localModel, ["shell", "websearch"])
    expect(localPrompt).toContain("You are running on a small local model")
    expect(localPrompt).toContain("call web search first")
    expect(localPrompt).toContain("Never invent a URL")
    expect(localPrompt).toContain("Do not try to take screenshots or control the desktop")

    const remotePrompt = OptimizePlugin.apply(base, remoteModel, ["shell", "websearch"])
    expect(remotePrompt).not.toContain("You are running on a small local model")
  })

  test("has no desktop control or screenshot tool in the source registry", () => {
    const core = path.resolve(import.meta.dir, "..", "src")
    expect(existsSync(path.join(core, "tool", "plugin", "computer.ts"))).toBe(false)
    expect(existsSync(path.join(core, "tool", "computer"))).toBe(false)
    const internal = readFileSync(path.join(core, "plugin", "internal.ts"), "utf8")
    expect(internal.toLowerCase()).not.toContain("computer")
  })
})
