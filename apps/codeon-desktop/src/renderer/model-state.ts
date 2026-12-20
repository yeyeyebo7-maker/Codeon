import type {
  Bootstrap,
  CatalogStatus,
  IntegrationInfo,
  ModelInfo,
  ModelRef,
  ProviderInfo,
  SelectionStatus,
} from './types'

export type ModelUiPhase =
  | 'loading'
  | 'empty'
  | 'connected-no-models'
  | 'available-no-selection'
  | 'selected'
  | 'unavailable'
  | 'error'

export type ConnectedModelProvider = {
  id: string
  name: string
  modelCount: number
}

export type ModelControlState = {
  phase: ModelUiPhase
  models: ModelInfo[]
  selectedModel: ModelRef | null
  selectedModelInfo: ModelInfo | null
  connectedProviders: ConnectedModelProvider[]
  catalogStatus: CatalogStatus
  catalogError: string | null
  selectionStatus: SelectionStatus
}

type ModelStateBoot = Pick<
  Bootstrap,
  'models' | 'providers' | 'integrations'
> &
  Partial<Pick<Bootstrap, 'catalogStatus' | 'catalogError' | 'selectionStatus'>>

export function connectedModelProviders(
  models: ModelInfo[],
  providers: ProviderInfo[],
  integrations: IntegrationInfo[],
): ConnectedModelProvider[] {
  const providersByID = new Map(providers.map((provider) => [provider.id, provider]))
  const connected = new Map<string, ConnectedModelProvider>()
  const modelCountFor = (id: string) => {
    const provider = providersByID.get(id)
    if (provider) return provider.modelCount
    return models.filter((model) => model.providerID === id).length
  }

  for (const integration of integrations) {
    if (!integration.connected) continue
    connected.set(integration.id, {
      id: integration.id,
      name: integration.name || integration.id,
      modelCount: modelCountFor(integration.id),
    })
  }

  for (const provider of providers) {
    if (connected.has(provider.id)) continue
    const custom = provider.custom === true || provider.id.startsWith('custom-')
    const count = modelCountFor(provider.id)
    if (!custom && count === 0) continue
    connected.set(provider.id, {
      id: provider.id,
      name: provider.name || provider.id,
      modelCount: count,
    })
  }

  return Array.from(connected.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export function deriveModelControl(boot: ModelStateBoot, selectedModel: ModelRef | null): ModelControlState {
  const models = boot.models ?? []
  const providers = boot.providers ?? []
  const integrations = boot.integrations ?? []
  const catalogStatus: CatalogStatus = boot.catalogStatus ?? 'ready'
  const catalogError = boot.catalogError ?? null
  const selectedModelInfo = selectedModel
    ? (models.find(
        (model) => model.providerID === selectedModel.providerID && model.id === selectedModel.id,
      ) ?? null)
    : null
  const connectedProviders = connectedModelProviders(models, providers, integrations)

  let selectionStatus: SelectionStatus
  if (!selectedModel) selectionStatus = 'none'
  else if (selectedModelInfo) selectionStatus = 'valid'
  else selectionStatus = 'unavailable'

  let phase: ModelUiPhase
  if (catalogStatus === 'loading') phase = 'loading'
  else if (selectedModelInfo) phase = 'selected'
  else if (selectedModel) phase = 'unavailable'
  else if (catalogStatus === 'error') phase = 'error'
  else if (models.length > 0) phase = 'available-no-selection'
  else if (connectedProviders.length > 0) phase = 'connected-no-models'
  else phase = 'empty'

  return {
    phase,
    models,
    selectedModel,
    selectedModelInfo,
    connectedProviders,
    catalogStatus,
    catalogError,
    selectionStatus,
  }
}
