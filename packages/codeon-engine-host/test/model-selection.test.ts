import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Engine } from '../src/engine'
import { reconcileModelSelection } from '../src/model-selection'

const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function makePaths() {
  const root = mkdtempSync(path.join(tmpdir(), 'codeon-model-selection-test-'))
  dirs.push(root)
  const dataDir = path.join(root, 'data')
  const engineDir = path.join(dataDir, 'engine')
  const workspaceDir = path.join(engineDir, 'workspace')
  const configDir = path.join(engineDir, 'config')
  mkdirSync(workspaceDir, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  return {
    dataDir,
    engineDir,
    configDir,
    dbPath: path.join(engineDir, 'codeon.db'),
    workspaceDir,
    settingsPath: path.join(dataDir, 'settings.json'),
    xdgData: path.join(engineDir, 'xdg', 'data'),
    xdgConfig: path.join(engineDir, 'xdg', 'config'),
    xdgState: path.join(engineDir, 'xdg', 'state'),
    xdgCache: path.join(engineDir, 'xdg', 'cache'),
  }
}

function model(providerID: string, id: string, name = id, variants: string[] = []) {
  return {
    providerID,
    id,
    name,
    enabled: true,
    variants: variants.map((variant) => ({ id: variant })),
    limit: { context: 128_000, output: 4_096 },
  }
}

function provider(id: string, name = id, settings: Record<string, any> = {}) {
  return { id, name, activation: 'auto', settings, models: [] }
}

function integration(id: string, name = id) {
  return {
    id,
    name,
    methods: [{ type: 'key', id: 'key', label: 'API key' }],
  }
}

type FakeOptions = {
  models?: any[] | ((connected: Set<string>) => any[] | Promise<any[]>)
  providers?: any[]
  integrations?: any[]
  defaultModel?: any
  connected?: string[]
  failModels?: boolean
  failMessage?: string
  failIntegrations?: boolean
  discoveryDelayMs?: number | ((providerID: string) => number)
}

function makeFakeSdk(options: FakeOptions = {}) {
  const connected = new Set(options.connected ?? [])
  const connectedAt = new Map<string, number>()
  const modelsInput = options.models ?? []
  const integrations = options.integrations ?? [integration('nvidia', 'NVIDIA')]
  const providers = options.providers ?? [provider('nvidia', 'NVIDIA')]
  const state = { failModels: Boolean(options.failModels), failMessage: options.failMessage }
  const data = <T>(value: T) => ({ data: value })
  const sdk = {
    location: {
      get: async () => data({}),
      reload: async () => data({}),
    },
    agent: { list: async () => data([{ id: 'build', name: 'Build' }]) },
    integration: {
      list: async () => {
        if (options.failIntegrations) throw new Error('Integration catalog failed to load.')
        return data(
          integrations.map((item) => ({
            ...item,
            connections: connected.has(item.id) ? [{}] : [],
          })),
        )
      },
      connect: {
        key: async ({ integrationID }: { integrationID: string }) => {
          connected.add(integrationID)
          connectedAt.set(integrationID, Date.now())
          return data({})
        },
      },
    },
    provider: {
      list: async () => data(providers),
    },
    model: {
      list: async () => {
        if (state.failModels) throw new Error(state.failMessage ?? 'Provider API is unavailable.')
        const list =
          typeof modelsInput === 'function' ? await modelsInput(connected) : modelsInput
        const delay = options.discoveryDelayMs
        const visible =
          delay === undefined
            ? list
            : (list as any[]).filter((item) => {
                const started = connectedAt.get(item.providerID)
                if (started === undefined) return true
                const waitMs = typeof delay === 'function' ? delay(item.providerID) : delay
                return Date.now() - started >= waitMs
              })
        return data(visible)
      },
      default: async () => data(options.defaultModel ?? null),
    },
    command: { list: async () => data([]) },
    session: { list: async () => data([]) },
    project: { list: async () => [] },
  }
  return { sdk, connected, state }
}

function writeSavedModel(paths: ReturnType<typeof makePaths>, selectedModel: any) {
  mkdirSync(path.dirname(paths.settingsPath), { recursive: true })
  writeFileSync(paths.settingsPath, JSON.stringify({ selectedModel }), 'utf8')
}

function savedModel(paths: ReturnType<typeof makePaths>) {
  return JSON.parse(readFileSync(paths.settingsPath, 'utf8')).selectedModel
}

function setupEngine(options: FakeOptions = {}) {
  const paths = makePaths()
  const fake = makeFakeSdk(options)
  const engine = new Engine(paths, () => undefined)
  ;(engine as any).sdk = fake.sdk
  return { paths, engine, ...fake }
}

describe('reconcileModelSelection', () => {
  test('keeps a valid saved model and preserves its variant', () => {
    const models = [{ providerID: 'p', id: 'm', variants: ['low', 'high'], defaultVariant: 'low' }]
    const decision = reconcileModelSelection({
      models,
      defaultModel: null,
      savedModel: { providerID: 'p', id: 'm', variant: 'high' },
      catalogStatus: 'ready',
    })
    expect(decision).toEqual({
      selectedModel: { providerID: 'p', id: 'm', variant: 'high' },
      selectionStatus: 'valid',
      changed: false,
    })
  })

  test('drops an invalid saved variant without losing the model', () => {
    const models = [{ providerID: 'p', id: 'm', variants: ['low'], defaultVariant: 'low' }]
    const decision = reconcileModelSelection({
      models,
      defaultModel: null,
      savedModel: { providerID: 'p', id: 'm', variant: 'bogus' },
      catalogStatus: 'ready',
    })
    expect(decision.selectedModel).toEqual({ providerID: 'p', id: 'm' })
    expect(decision.changed).toBe(true)
  })

  test('selects the SDK default when no model is saved', () => {
    const models = [
      { providerID: 'a', id: 'a1', variants: [], defaultVariant: null },
      { providerID: 'b', id: 'b1', variants: [], defaultVariant: null },
    ]
    const decision = reconcileModelSelection({
      models,
      defaultModel: { providerID: 'b', id: 'b1' },
      savedModel: null,
      catalogStatus: 'ready',
    })
    expect(decision.selectedModel).toEqual({ providerID: 'b', id: 'b1' })
    expect(decision.changed).toBe(true)
  })

  test('prefers the newly connected provider when there is no SDK default', () => {
    const models = [
      { providerID: 'a', id: 'a1', variants: [], defaultVariant: null },
      { providerID: 'b', id: 'b1', variants: [], defaultVariant: null },
    ]
    const decision = reconcileModelSelection({
      models,
      defaultModel: null,
      savedModel: null,
      catalogStatus: 'ready',
      preferredProviderID: 'b',
    })
    expect(decision.selectedModel).toEqual({ providerID: 'b', id: 'b1' })
  })

  test('keeps the saved model unchanged while the catalog is unavailable', () => {
    const saved = { providerID: 'p', id: 'm' }
    const decision = reconcileModelSelection({
      models: [],
      defaultModel: null,
      savedModel: saved,
      catalogStatus: 'error',
    })
    expect(decision).toEqual({ selectedModel: saved, selectionStatus: 'unavailable', changed: false })
  })
})

describe('Engine model selection state', () => {
  test('first launch with nothing connected returns an empty ready catalog', async () => {
    const { engine, paths } = setupEngine({ models: [], connected: [] })
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.models).toEqual([])
    expect(snapshot.catalogStatus).toBe('ready')
    expect(snapshot.catalogError).toBeNull()
    expect(snapshot.settings.selectedModel).toBeNull()
    expect(snapshot.selectionStatus).toBe('none')
    expect(snapshot.localRuntimes.every((item: any) => !item.detected)).toBe(true)
    expect(existsSync(paths.settingsPath)).toBe(false)
  })

  test('a connected provider with zero models stays connected and is not cleared as disconnected', async () => {
    const { engine } = setupEngine({ models: [], connected: ['nvidia'] })
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.catalogStatus).toBe('ready')
    expect(snapshot.selectionStatus).toBe('none')
    expect(snapshot.settings.selectedModel).toBeNull()
    const nvidia = snapshot.integrations.find((item: any) => item.id === 'nvidia')
    expect(nvidia?.connected).toBe(true)
  })

  test('NVIDIA or another connected provider selects a saved model on first load and persists it', async () => {
    for (const providerID of ['nvidia', 'openrouter']) {
      const models = [model(providerID, 'model-a', 'Model A'), model(providerID, 'model-b', 'Model B')]
      const { engine, paths } = setupEngine({
        models,
        providers: [provider(providerID, providerID === 'nvidia' ? 'NVIDIA' : 'OpenRouter')],
        integrations: [integration(providerID, providerID === 'nvidia' ? 'NVIDIA' : 'OpenRouter')],
        connected: [providerID],
      })
      const snapshot = await engine.dispatch('bootstrap')
      expect(snapshot.catalogStatus).toBe('ready')
      expect(snapshot.selectionStatus).toBe('valid')
      expect(snapshot.settings.selectedModel).toEqual({ providerID, id: 'model-a' })
      expect(savedModel(paths)).toEqual({ providerID, id: 'model-a' })
      expect(snapshot.providers.find((item: any) => item.id === providerID)?.modelCount).toBe(2)
    }
  })

  test('a valid saved model survives a restart and is not replaced by the SDK default', async () => {
    const paths = makePaths()
    writeSavedModel(paths, { providerID: 'nvidia', id: 'model-b' })
    const fake = makeFakeSdk({
      models: [model('nvidia', 'model-a', 'Model A'), model('nvidia', 'model-b', 'Model B')],
      providers: [provider('nvidia', 'NVIDIA')],
      connected: ['nvidia'],
      defaultModel: { providerID: 'nvidia', id: 'model-a' },
    })
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = fake.sdk
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-b' })
    expect(snapshot.selectionStatus).toBe('valid')
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'model-b' })
  })

  test('connecting a provider with no saved selection selects its default model and waits for discovery', async () => {
    for (const providerID of ['nvidia', 'openrouter']) {
      const modelsByProvider = [model(providerID, 'model-a', 'Model A'), model(providerID, 'model-b', 'Model B')]
      const { engine, paths } = setupEngine({
        models: (connected) => (connected.has(providerID) ? modelsByProvider : []),
        providers: [provider(providerID, providerID === 'nvidia' ? 'NVIDIA' : 'OpenRouter')],
        integrations: [integration(providerID, providerID === 'nvidia' ? 'NVIDIA' : 'OpenRouter')],
      })
      const snapshot = await engine.dispatch('integrations.connectKey', {
        integrationID: providerID,
        key: 'test-key',
      })
      expect(snapshot.catalogStatus).toBe('ready')
      expect(snapshot.integrations.find((item: any) => item.id === providerID)?.connected).toBe(true)
      expect(snapshot.settings.selectedModel).toEqual({ providerID, id: 'model-a' })
      expect(savedModel(paths)).toEqual({ providerID, id: 'model-a' })
    }
  })

  test('connecting a second provider does not replace a valid saved selection', async () => {
    const paths = makePaths()
    writeSavedModel(paths, { providerID: 'provider-a', id: 'model-a' })
    const fake = makeFakeSdk({
      models: [model('provider-a', 'model-a', 'Model A'), model('provider-b', 'model-b', 'Model B')],
      providers: [provider('provider-a', 'Provider A'), provider('provider-b', 'Provider B')],
      integrations: [integration('provider-a', 'Provider A'), integration('provider-b', 'Provider B')],
      connected: ['provider-a'],
    })
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = fake.sdk
    const snapshot = await engine.dispatch('integrations.connectKey', {
      integrationID: 'provider-b',
      key: 'test-key',
    })
    expect(snapshot.integrations.find((item: any) => item.id === 'provider-b')?.connected).toBe(true)
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'provider-a', id: 'model-a' })
    expect(savedModel(paths)).toEqual({ providerID: 'provider-a', id: 'model-a' })
  })

  test('local models are selected without any cloud provider', async () => {
    const localProvider = provider('custom-codeon-local', 'Local Models', { baseURL: 'http://127.0.0.1:18080/v1' })
    const { engine, paths } = setupEngine({
      models: [model('custom-codeon-local', 'local-a', 'Local A')],
      providers: [localProvider],
      integrations: [integration('nvidia', 'NVIDIA')],
      connected: [],
    })
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.catalogStatus).toBe('ready')
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'custom-codeon-local', id: 'local-a' })
    expect(snapshot.models[0]?.isLocal).toBe(true)
    expect(snapshot.localRuntimes.every((item: any) => !item.detected)).toBe(true)
    expect(savedModel(paths)).toEqual({ providerID: 'custom-codeon-local', id: 'local-a' })
  })

  test('a provider API error keeps the saved model in settings and returns an unavailable state', async () => {
    const paths = makePaths()
    writeSavedModel(paths, { providerID: 'nvidia', id: 'model-a' })
    const fake = makeFakeSdk({
      models: [model('nvidia', 'model-a', 'Model A')],
      providers: [provider('nvidia', 'NVIDIA')],
      connected: ['nvidia'],
      failModels: true,
      failMessage: 'Provider API timed out.',
    })
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = fake.sdk
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.catalogStatus).toBe('error')
    expect(snapshot.catalogError).toContain('Provider API timed out')
    expect(snapshot.models).toEqual([])
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    expect(snapshot.selectionStatus).toBe('unavailable')
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'model-a' })

    fake.state.failModels = false
    const recovered = await engine.dispatch('bootstrap')
    expect(recovered.catalogStatus).toBe('ready')
    expect(recovered.catalogError).toBeNull()
    expect(recovered.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    expect(recovered.selectionStatus).toBe('valid')
  })

  test('a temporary error after a good catalog keeps the last good model list', async () => {
    const { engine, paths, state } = setupEngine({
      models: [model('nvidia', 'model-a', 'Model A')],
      providers: [provider('nvidia', 'NVIDIA')],
      connected: ['nvidia'],
    })
    const ready = await engine.dispatch('bootstrap')
    expect(ready.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    state.failModels = true
    const failed = await engine.dispatch('bootstrap')
    expect(failed.catalogStatus).toBe('error')
    expect(failed.models).toHaveLength(1)
    expect(failed.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    expect(failed.selectionStatus).toBe('valid')
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'model-a' })
  })

  test('a stale saved model clears only after a complete successful catalog and selects a fallback', async () => {
    const paths = makePaths()
    writeSavedModel(paths, { providerID: 'nvidia', id: 'removed-model' })
    const fake = makeFakeSdk({
      models: [model('nvidia', 'new-model', 'New Model')],
      providers: [provider('nvidia', 'NVIDIA')],
      connected: ['nvidia'],
    })
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = fake.sdk
    const snapshot = await engine.dispatch('bootstrap')
    expect(snapshot.catalogStatus).toBe('ready')
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'new-model' })
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'new-model' })
  })

  test('an automatic fallback does not overwrite a user choice made while the catalog loads', async () => {
    const paths = makePaths()
    let release!: () => void
    let listCalled!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const called = new Promise<void>((resolve) => {
      listCalled = resolve
    })
    const fake = makeFakeSdk({
      models: async () => {
        listCalled()
        await gate
        return [model('nvidia', 'model-a', 'Model A')]
      },
      providers: [provider('nvidia', 'NVIDIA')],
      connected: ['nvidia'],
    })
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = fake.sdk
    const firstLoad = engine.dispatch('bootstrap')
    await called
    ;(engine as any).selectionGeneration++
    release()
    const snapshot = await firstLoad
    expect(snapshot.settings.selectedModel).toBeNull()
    expect(snapshot.selectionStatus).toBe('none')

    const next = await engine.dispatch('bootstrap')
    expect(next.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'model-a' })
  })

  test('connecting a provider waits for delayed discovery past the startup grace period', async () => {
    const { engine, paths } = setupEngine({
      models: (connected) => (connected.has('nvidia') ? [model('nvidia', 'model-a', 'Model A')] : []),
      providers: [provider('nvidia', 'NVIDIA')],
      integrations: [integration('nvidia', 'NVIDIA')],
      discoveryDelayMs: 2000,
    })
    const snapshot = await engine.dispatch('integrations.connectKey', {
      integrationID: 'nvidia',
      key: 'test-key',
    })
    expect(snapshot.catalogStatus).toBe('ready')
    expect(snapshot.models).toHaveLength(1)
    expect(snapshot.selectionStatus).toBe('valid')
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'model-a' })
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'model-a' })
  })

  test('a newly connected provider with delayed discovery is preferred over an older provider', async () => {
    const { engine, paths } = setupEngine({
      models: (connected) => [
        ...(connected.has('old') ? [model('old', 'old-a', 'Old A')] : []),
        ...(connected.has('nvidia') ? [model('nvidia', 'nvidia-a', 'NVIDIA A')] : []),
      ],
      providers: [provider('old', 'Old'), provider('nvidia', 'NVIDIA')],
      integrations: [integration('old', 'Old'), integration('nvidia', 'NVIDIA')],
      connected: ['old'],
      discoveryDelayMs: 900,
    })
    const snapshot = await engine.dispatch('integrations.connectKey', {
      integrationID: 'nvidia',
      key: 'test-key',
    })
    expect(snapshot.models).toHaveLength(2)
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'nvidia-a' })
    expect(snapshot.selectionStatus).toBe('valid')
    expect(savedModel(paths)).toEqual({ providerID: 'nvidia', id: 'nvidia-a' })
  })

  test('bootstrap can prefer the provider that just signed in when no model is saved', async () => {
    const { engine } = setupEngine({
      models: [model('old', 'old-a', 'Old A'), model('nvidia', 'nvidia-a', 'NVIDIA A')],
      providers: [provider('old', 'Old'), provider('nvidia', 'NVIDIA')],
      integrations: [integration('old', 'Old'), integration('nvidia', 'NVIDIA')],
      connected: ['old', 'nvidia'],
    })
    const snapshot = await engine.dispatch('bootstrap', { preferredProviderID: 'nvidia' })
    expect(snapshot.settings.selectedModel).toEqual({ providerID: 'nvidia', id: 'nvidia-a' })
    expect(snapshot.selectionStatus).toBe('valid')
  })

  test('bootstrap reports a catalog error promptly when integration listing fails', async () => {
    const { engine } = setupEngine({ models: [], connected: [], failIntegrations: true })
    const started = Date.now()
    const snapshot = await engine.dispatch('bootstrap')
    expect(Date.now() - started).toBeLessThan(5000)
    expect(snapshot.catalogStatus).toBe('error')
    expect(snapshot.catalogError).toContain('Integration catalog failed')
  })

  test('local provider config omits an unknown parameter count so reloads keep local models', async () => {
    const paths = makePaths()
    const engine = new Engine(paths, () => undefined)
    const base = {
      fileName: 'local.gguf',
      path: path.join(paths.dataDir, 'models', 'local.gguf'),
      quantization: 'Q4_K_M',
      architecture: 'llama',
      contextLength: 8192,
      contextTokens: 8192,
      layers: 32,
      modifiedAt: 1,
      requiredGb: 4,
      fit: 'good' as const,
      fitReason: '',
      source: null,
      parts: 1,
      supportsThinking: false,
      qwen35: false,
    }
    ;(engine as any).localModels.scanModels = async () => [
      {
        ...base,
        id: 'Unknown-Q4_K_M.gguf',
        fileName: 'Unknown-Q4_K_M.gguf',
        displayName: 'Unknown Model',
        sizeBytes: 1000,
        paramsB: null,
      },
      {
        ...base,
        id: 'Known-8B-Q4_K_M.gguf',
        fileName: 'Known-8B-Q4_K_M.gguf',
        displayName: 'Known Model',
        sizeBytes: 2000,
        paramsB: 8,
      },
    ]

    await (engine as any).syncLocalProvider()

    const config = JSON.parse(readFileSync(path.join(paths.configDir, 'codeon.json'), 'utf8'))
    const local = config.providers?.['custom-codeon-local']
    expect(local?.models?.['Unknown-Q4_K_M.gguf']).toBeDefined()
    expect(Object.prototype.hasOwnProperty.call(local.models['Unknown-Q4_K_M.gguf'], 'paramsB')).toBe(false)
    expect(local.models['Known-8B-Q4_K_M.gguf'].paramsB).toBe(8)
    expect(JSON.stringify(config)).not.toContain('"paramsB":null')
  })
})
