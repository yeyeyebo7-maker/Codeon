import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Engine } from '../src/engine'

const dirs: string[] = []

function makePaths() {
  const root = mkdtempSync(path.join(tmpdir(), 'codeon-engine-switch-test-'))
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

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function makeFakeSdk(sessionID: string, workspaceDir: string) {
  const models = [
    {
      providerID: 'provider-a',
      id: 'model-a',
      name: 'Model A',
      enabled: true,
      variants: [],
      limit: { context: 128_000, output: 4_096 },
    },
    {
      providerID: 'provider-b',
      id: 'model-b',
      name: 'Model B',
      enabled: true,
      variants: [],
      limit: { context: 128_000, output: 4_096 },
    },
  ]
  let current = { providerID: 'provider-a', id: 'model-a' }
  const sessions = new Map<string, any>([
    [
      sessionID,
      {
        id: sessionID,
        title: 'Switch test',
        location: { directory: workspaceDir },
        model: current,
        agent: 'build',
        time: { created: 1, updated: 1, busy: false },
      },
    ],
  ])
  const calls = {
    switchModels: [] as Array<{ sessionID: string; model: any }>,
    prompts: [] as Array<{ sessionID: string; text: string; model: { providerID: string; id: string } }>,
    commands: [] as Array<{ sessionID: string; name: string; model: { providerID: string; id: string } }>,
    interrupts: [] as string[],
  }
  const data = <T>(value: T) => ({ data: value })
  const sdk = {
    location: {
      get: async () => data({}),
      reload: async () => data({}),
    },
    agent: { list: async () => data([{ id: 'build', name: 'Build' }]) },
    integration: {
      list: async () =>
        data([
          {
            id: 'provider-a',
            name: 'Provider A',
            connections: [{}],
            methods: [{ type: 'key', id: 'key', label: 'API key' }],
          },
        ]),
    },
    provider: {
      list: async () =>
        data([
          { id: 'provider-a', name: 'Provider A', activation: 'auto', settings: {}, models: [] },
          { id: 'provider-b', name: 'Provider B', activation: 'auto', settings: {}, models: [] },
        ]),
    },
    model: {
      list: async () => data(models),
      default: async () => data(models[0]),
    },
    command: { list: async () => data([]) },
    session: {
      get: async ({ sessionID: id }: { sessionID: string }) => {
        const session = sessions.get(id)
        if (!session) throw new Error('Session not found')
        return { ...session, model: { ...current } }
      },
      switchModel: async ({ sessionID: id, model }: { sessionID: string; model: any }) => {
        calls.switchModels.push({ sessionID: id, model })
        current = { providerID: model.providerID, id: model.id }
        const session = sessions.get(id)!
        session.model = current
        return { ...session, model: { ...current } }
      },
      interrupt: async ({ sessionID: id }: { sessionID: string }) => {
        calls.interrupts.push(id)
        return { ok: true }
      },
      prompt: async ({ sessionID: id, text }: { sessionID: string; text: string }) => {
        const session = sessions.get(id)
        if (!session) throw new Error('Session not found')
        const route = { providerID: current.providerID, id: current.id }
        calls.prompts.push({ sessionID: id, text, model: route })
        return data({ sessionID: id, text, model: route })
      },
      command: async ({ sessionID: id, name }: { sessionID: string; name: string }) => {
        calls.commands.push({ sessionID: id, name, model: { ...current } })
        return { ok: true }
      },
    },
  }
  return { sdk, calls, models }
}

describe('Engine model switching', () => {
  test('sessions.setModel changes the real session model, records a verified receipt, and prompt routes to it', async () => {
    const paths = makePaths()
    const sessionID = 'session-switch-test'
    const { sdk, calls } = makeFakeSdk(sessionID, paths.workspaceDir)
    const events: Array<{ type: string; event: string; data: any }> = []
    const engine = new Engine(paths, (message) => events.push(message as any))
    ;(engine as any).sdk = sdk

    const switched = await engine.dispatch('sessions.setModel', {
      sessionID,
      model: { providerID: 'provider-b', id: 'model-b' },
    })
    expect(switched.model).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(switched.receipt.resolved).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(switched.receipt.verification).toBe('provider-request')
    expect(switched.receipt.fallback).toBe(false)
    expect(calls.switchModels.at(-1)?.model).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(switched.previous).toEqual({ providerID: 'provider-a', id: 'model-a' })
    expect(switched.contextReset).toBe(true)

    const confirmed = events.find((event) => event.type === 'event' && event.event === 'model.confirmed')
    expect(confirmed?.data.model).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(confirmed?.data.receipt.runtime.kind).toBe('provider')

    const prompted = await engine.dispatch('sessions.prompt', {
      sessionID,
      text: 'Which model is active?',
      model: { providerID: 'provider-b', id: 'model-b' },
    })
    expect(prompted.result.data.model).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(calls.prompts.at(-1)?.model).toEqual({ providerID: 'provider-b', id: 'model-b' })

    const diagnostics = await engine.dispatch('diagnostics.model')
    expect(diagnostics.sessions[sessionID].model).toEqual({ providerID: 'provider-b', id: 'model-b' })
    expect(diagnostics.sessions[sessionID].receipt.verification).toBe('provider-request')
    expect(existsSync(diagnostics.logPath)).toBe(true)
    const log = readFileSync(diagnostics.logPath, 'utf8')
    expect(log).toContain('"event":"model.switched"')
    expect(log).toContain('"event":"prompt.routed"')
    expect(log).toContain('provider-b/model-b')
  })

  test('an unavailable model fails closed and leaves the previous model and prompt count intact', async () => {
    const paths = makePaths()
    const sessionID = 'session-fail-test'
    const { sdk, calls } = makeFakeSdk(sessionID, paths.workspaceDir)
    const engine = new Engine(paths, () => undefined)
    ;(engine as any).sdk = sdk

    await engine.dispatch('sessions.setModel', {
      sessionID,
      model: { providerID: 'provider-b', id: 'model-b' },
    })
    const promptsBefore = calls.prompts.length
    const switchesBefore = calls.switchModels.length
    await expect(
      engine.dispatch('sessions.setModel', {
        sessionID,
        model: { providerID: 'provider-c', id: 'missing-model' },
      }),
    ).rejects.toThrow(/not available/i)
    await expect(
      engine.dispatch('sessions.prompt', {
        sessionID,
        text: 'Should fail',
        model: { providerID: 'provider-c', id: 'missing-model' },
      }),
    ).rejects.toThrow(/not available/i)
    expect(calls.prompts.length).toBe(promptsBefore)
    expect(calls.switchModels.length).toBe(switchesBefore)
    const diagnostics = await engine.dispatch('diagnostics.model')
    expect(diagnostics.sessions[sessionID].model).toEqual({ providerID: 'provider-b', id: 'model-b' })
  })
})
