import { describe, expect, test } from 'bun:test'

import { connectedModelProviders, deriveModelControl } from '../src/renderer/model-state'
import type { IntegrationInfo, ModelInfo, ProviderInfo } from '../src/renderer/types'

function model(providerID: string, id: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    providerID,
    id,
    name: id,
    providerName: providerID,
    variants: [],
    defaultVariant: null,
    context: 128000,
    output: 4096,
    reasoning: false,
    isLocal: providerID === 'custom-codeon-local',
    quantization: null,
    lowQuality: false,
    status: 'active',
    ...overrides,
  }
}

function provider(id: string, modelCount: number, overrides: Partial<ProviderInfo> = {}): ProviderInfo {
  return {
    id,
    name: id,
    activation: 'auto',
    isLocal: false,
    modelCount,
    ...overrides,
  }
}

function integration(id: string, connected: boolean, name = id): IntegrationInfo {
  return {
    id,
    name,
    connected,
    methods: [{ type: 'key', id: null, label: 'API key', form: null }],
    priority: 999,
  }
}

function boot(overrides: Partial<Parameters<typeof deriveModelControl>[0]> = {}) {
  return {
    models: [] as ModelInfo[],
    providers: [] as ProviderInfo[],
    integrations: [] as IntegrationInfo[],
    catalogStatus: 'ready' as const,
    catalogError: null,
    selectionStatus: 'none' as const,
    ...overrides,
  }
}

describe('model control states', () => {
  test('first launch with nothing configured is empty', () => {
    const state = deriveModelControl(boot(), null)
    expect(state.phase).toBe('empty')
    expect(state.connectedProviders).toEqual([])
    expect(state.selectionStatus).toBe('none')
  })

  test('connected provider with no models is not treated as disconnected or empty', () => {
    const state = deriveModelControl(
      boot({ integrations: [integration('nvidia', true, 'NVIDIA')] }),
      null,
    )
    expect(state.phase).toBe('connected-no-models')
    expect(state.connectedProviders).toEqual([{ id: 'nvidia', name: 'NVIDIA', modelCount: 0 }])
  })

  test('connected NVIDIA with models and no selection is selectable', () => {
    const models = [model('nvidia', 'model-a', { name: 'Model A', providerName: 'NVIDIA' })]
    const state = deriveModelControl(
      boot({ models, providers: [provider('nvidia', 1, { name: 'NVIDIA' })], integrations: [integration('nvidia', true, 'NVIDIA')] }),
      null,
    )
    expect(state.phase).toBe('available-no-selection')
    expect(state.models).toHaveLength(1)
  })

  test('valid selected model is displayed as selected', () => {
    const selected = { providerID: 'nvidia', id: 'model-a' }
    const models = [model('nvidia', 'model-a', { name: 'Model A', providerName: 'NVIDIA' })]
    const state = deriveModelControl(
      boot({ models, providers: [provider('nvidia', 1, { name: 'NVIDIA' })], integrations: [integration('nvidia', true, 'NVIDIA')] }),
      selected,
    )
    expect(state.phase).toBe('selected')
    expect(state.selectedModelInfo?.name).toBe('Model A')
    expect(state.selectionStatus).toBe('valid')
  })

  test('another cloud provider uses the same state path', () => {
    const models = [model('openrouter', 'vendor/model', { name: 'Vendor Model', providerName: 'OpenRouter' })]
    const state = deriveModelControl(
      boot({
        models,
        providers: [provider('openrouter', 1, { name: 'OpenRouter' })],
        integrations: [integration('openrouter', true, 'OpenRouter')],
      }),
      { providerID: 'openrouter', id: 'vendor/model' },
    )
    expect(state.phase).toBe('selected')
    expect(state.connectedProviders[0]?.name).toBe('OpenRouter')
  })

  test('local models appear without a cloud provider', () => {
    const models = [model('custom-codeon-local', 'local-model', { name: 'Local Model' })]
    const state = deriveModelControl(
      boot({ models, providers: [provider('custom-codeon-local', 1, { name: 'Local Models', custom: true, isLocal: true })] }),
      null,
    )
    expect(state.phase).toBe('available-no-selection')
    expect(state.models[0]?.isLocal).toBe(true)
  })

  test('multiple connected providers keep the selected provider', () => {
    const models = [model('provider-a', 'a'), model('provider-b', 'b')]
    const state = deriveModelControl(
      boot({
        models,
        providers: [provider('provider-a', 1), provider('provider-b', 1)],
        integrations: [integration('provider-a', true), integration('provider-b', true)],
      }),
      { providerID: 'provider-b', id: 'b' },
    )
    expect(state.phase).toBe('selected')
    expect(state.selectedModel).toEqual({ providerID: 'provider-b', id: 'b' })
    expect(state.connectedProviders.map((item) => item.id)).toEqual(['provider-a', 'provider-b'])
  })

  test('catalog error keeps a saved model as unavailable, not empty', () => {
    const state = deriveModelControl(
      boot({
        catalogStatus: 'error',
        catalogError: 'Provider API is unavailable.',
        integrations: [integration('nvidia', true, 'NVIDIA')],
      }),
      { providerID: 'nvidia', id: 'model-a' },
    )
    expect(state.phase).toBe('unavailable')
    expect(state.selectionStatus).toBe('unavailable')
    expect(state.catalogError).toBe('Provider API is unavailable.')
  })

  test('catalog error with no saved model is an error state, not first launch', () => {
    const state = deriveModelControl(
      boot({ catalogStatus: 'error', catalogError: 'Timeout' }),
      null,
    )
    expect(state.phase).toBe('error')
  })

  test('loading catalog shows loading state', () => {
    const state = deriveModelControl(boot({ catalogStatus: 'loading' }), null)
    expect(state.phase).toBe('loading')
  })

  test('connected custom provider with zero models counts as connected', () => {
    expect(
      connectedModelProviders(
        [],
        [provider('custom-local-api', 0, { name: 'My API', custom: true })],
        [],
      ),
    ).toEqual([{ id: 'custom-local-api', name: 'My API', modelCount: 0 }])
  })
})
