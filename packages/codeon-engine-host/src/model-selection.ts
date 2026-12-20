import type { ModelRef } from './model-routing'

export type CatalogStatus = 'loading' | 'ready' | 'error'
export type SelectionStatus = 'valid' | 'unavailable' | 'none'

export type CatalogModelLike = {
  providerID: string
  id: string
  variants: string[]
  defaultVariant: string | null
}

export type SelectionDecision = {
  selectedModel: ModelRef | null
  selectionStatus: SelectionStatus
  changed: boolean
}

export function reconcileModelSelection(input: {
  models: CatalogModelLike[]
  defaultModel: ModelRef | null
  savedModel: ModelRef | null
  catalogStatus: CatalogStatus
  preferredProviderID?: string | null
  allowAutoSelect?: boolean
}): SelectionDecision {
  const { models, defaultModel, savedModel, catalogStatus } = input
  const allowAutoSelect = input.allowAutoSelect !== false

  if (savedModel) {
    const match = models.find(
      (model) => model.providerID === savedModel.providerID && model.id === savedModel.id,
    )
    if (match) {
      const variant =
        savedModel.variant && match.variants.includes(savedModel.variant) ? savedModel.variant : undefined
      const selectedModel: ModelRef = variant
        ? { providerID: match.providerID, id: match.id, variant }
        : { providerID: match.providerID, id: match.id }
      const changed =
        (savedModel.variant ?? '') !== (selectedModel.variant ?? '') ||
        savedModel.providerID !== selectedModel.providerID ||
        savedModel.id !== selectedModel.id
      return { selectedModel, selectionStatus: 'valid', changed }
    }
    if (catalogStatus !== 'ready') {
      return { selectedModel: savedModel, selectionStatus: 'unavailable', changed: false }
    }
    // A complete, successful catalog no longer contains the saved model.
    if (!allowAutoSelect) {
      return { selectedModel: null, selectionStatus: 'none', changed: true }
    }
  } else if (catalogStatus !== 'ready' || models.length === 0 || !allowAutoSelect) {
    return { selectedModel: null, selectionStatus: 'none', changed: false }
  }

  if (models.length === 0) {
    return { selectedModel: null, selectionStatus: 'none', changed: Boolean(savedModel) }
  }

  const defaultMatch =
    defaultModel &&
    models.find((model) => model.providerID === defaultModel.providerID && model.id === defaultModel.id)
  let match = defaultMatch || undefined
  if (!match && input.preferredProviderID) {
    match = models.find((model) => model.providerID === input.preferredProviderID)
  }
  if (!match) match = models[0]
  if (!match) return { selectedModel: null, selectionStatus: 'none', changed: Boolean(savedModel) }

  const variant =
    defaultMatch && defaultModel?.variant && match.variants.includes(defaultModel.variant)
      ? defaultModel.variant
      : undefined
  const selectedModel: ModelRef = variant
    ? { providerID: match.providerID, id: match.id, variant }
    : { providerID: match.providerID, id: match.id }
  return { selectedModel, selectionStatus: 'valid', changed: true }
}
