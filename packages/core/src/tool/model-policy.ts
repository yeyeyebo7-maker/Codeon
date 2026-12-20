import type { Model } from "@codeon/schema/model"

const fullCodeModeHidden = ["glob", "grep", "webfetch"] as const
const smallLocalHidden = [
  "artifact_create",
  "artifact_read",
  "artifact_update",
  "artifact_delete",
  "generate_image",
  "generate_video",
  "subagent",
  "worktree_create",
  "worktree_list",
  "worktree_remove",
] as const

const LOCAL_PROVIDER_IDS = new Set(["custom-codeon-local", "ollama", "lmstudio", "vllm"])

type ModelIdentity = {
  readonly providerID?: string
  readonly id?: string
  readonly modelID?: string
  readonly name?: string
  readonly local?: boolean
  readonly sizeBytes?: number
  readonly paramsB?: number
}

export interface ModelTools {
  readonly hidden: Set<string>
  readonly direct: Set<string>
}

export function isLocalModel(model: ModelIdentity | undefined): boolean {
  if (!model) return false
  if (model.local === true) return true
  const providerID = (model.providerID ?? "").toLowerCase()
  return LOCAL_PROVIDER_IDS.has(providerID)
}

/** True for local models with roughly under 4B parameters, based on catalog metadata or the model file name. */
export function isSmallLocalModel(model: ModelIdentity | undefined): boolean {
  if (!model || !isLocalModel(model)) return false
  if (model.paramsB !== undefined && Number.isFinite(model.paramsB)) return model.paramsB > 0 && model.paramsB < 4
  if (model.sizeBytes !== undefined && Number.isFinite(model.sizeBytes)) {
    if (model.sizeBytes > 0 && model.sizeBytes < 2_500_000_000) return true
  }
  const text = `${model?.id ?? ""} ${model?.modelID ?? ""} ${model?.name ?? ""}`
  const matches = [...text.matchAll(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?![a-z0-9])/gi)]
  for (const match of matches) {
    const value = Number(match[1])
    if (Number.isFinite(value) && value > 0) return value < 4
  }
  return false
}

export function modelTools(input: {
  readonly model?: Model.Info
  readonly websearch: boolean
  readonly fullCodeMode: boolean
}): ModelTools {
  const hidden = new Set<string>()
  if (!input.websearch) hidden.add("websearch")
  // Code Mode programs search and fetch through shell and their `fetch` global, so these tools only add noise.
  if (input.fullCodeMode) for (const name of fullCodeModeHidden) hidden.add(name)

  // GPT-5+ edits with patch; every other model edits with edit and write.
  if (input.model) {
    for (const name of usesPatch(input.model) ? ["edit", "write"] : ["patch"]) hidden.add(name)
    // Small local models get a focused tool set: core coding, skills, search, and Codeon session tools stay.
    if (isSmallLocalModel(input.model)) for (const name of smallLocalHidden) hidden.add(name)
  }

  return { hidden, direct: new Set<string>() }
}

function usesPatch(model: Model.Info) {
  const id = model.id.toLowerCase()
  const modelID = model.modelID.toLowerCase()
  return (
    (id.includes("gpt-") || modelID.includes("gpt-")) &&
    !id.includes("oss") &&
    !modelID.includes("oss") &&
    !id.includes("gpt-4") &&
    !modelID.includes("gpt-4")
  )
}
