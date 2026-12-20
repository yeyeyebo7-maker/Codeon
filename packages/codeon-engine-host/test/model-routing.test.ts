import { afterAll, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { localEngineArgs, verifyLoadedModel, type LocalModelInfo } from '../src/local-models'
import {
  canonicalModelKey,
  limitPolicyForProvider,
  normalizeModelRef,
  providerReceipt,
  sameModelRef,
} from '../src/model-routing'

const tempDirs: string[] = []
const servers: Server[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'codeon-routing-test-'))
  tempDirs.push(dir)
  return dir
}

async function startServer(handler: (url: string) => { status: number; body: unknown }): Promise<number> {
  const server = createServer((request, response) => {
    const result = handler(request.url ?? '/')
    response.writeHead(result.status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(result.body))
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Server did not bind a port.')
  return address.port
}

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})

function localModel(filePath: string, id = 'Model-A-Q4'): LocalModelInfo {
  return {
    id,
    fileName: path.basename(filePath),
    path: filePath,
    displayName: 'Model A',
    sizeBytes: 1024,
    quantization: 'Q4_K_M',
    architecture: 'qwen3',
    contextLength: 8192,
    contextTokens: 4096,
    layers: 32,
    modifiedAt: Date.now(),
    requiredGb: 6,
    fit: 'good',
    fitReason: 'Fits',
    source: 'test/repo',
    parts: 1,
    supportsThinking: false,
    qwen35: false,
  }
}

describe('local engine launch', () => {
  test('uses one slot so concurrent requests do not share and overflow the context KV pool', () => {
    const model = localModel('C:/models/Qwen3.5.gguf')
    const args = localEngineArgs(model, 64529)
    expect(args).toContain('--ctx-size')
    expect(args[args.indexOf('--ctx-size') + 1]).toBe(String(model.contextTokens))
    expect(args[args.indexOf('--parallel') + 1]).toBe('1')
    expect(args[args.indexOf('--model') + 1]).toBe(model.path)
    expect(args[args.indexOf('--port') + 1]).toBe('64529')
  })
})

describe('model routing identity', () => {
  test('canonical key includes provider, model, and variant', () => {
    expect(canonicalModelKey({ providerID: 'custom-codeon-local', id: 'Model-A-Q4' })).toBe(
      'custom-codeon-local/Model-A-Q4',
    )
    expect(
      canonicalModelKey({ providerID: 'custom-codeon-local', id: 'Model-A-Q4', variant: 'thinking' }),
    ).toBe('custom-codeon-local/Model-A-Q4@thinking')
  })

  test('variant changes keep model identity; different model IDs do not match', () => {
    const base = { providerID: 'custom-codeon-local', id: 'Model-A-Q4' }
    expect(sameModelRef(base, { ...base, variant: 'thinking' })).toBe(false)
    expect(sameModelRef({ ...base, variant: 'none' }, { ...base, variant: 'none' })).toBe(true)
    expect(sameModelRef(base, { providerID: 'custom-codeon-local', id: 'Model-B-Q4' })).toBe(false)
  })

  test('normalization rejects incomplete refs and preserves variants', () => {
    expect(normalizeModelRef(null)).toBeNull()
    expect(normalizeModelRef({ providerID: '', id: 'x' })).toBeNull()
    expect(normalizeModelRef({ providerID: 'openai', id: 'gpt-5', variant: 'high' })).toEqual({
      providerID: 'openai',
      id: 'gpt-5',
      variant: 'high',
    })
  })

  test('provider receipts record the exact requested/resolved model with no fallback', () => {
    const ref = { providerID: 'openai', id: 'gpt-5', variant: 'high' }
    const receipt = providerReceipt(ref, ref)
    expect(receipt.requested).toEqual(ref)
    expect(receipt.resolved).toEqual(ref)
    expect(receipt.runtime.kind).toBe('provider')
    expect(receipt.fallback).toBe(false)
    expect(receipt.runtime.alias).toBe('openai/gpt-5@high')
  })

  test('limit policy never labels unknown provider limits as unlimited', () => {
    expect(limitPolicyForProvider('custom-codeon-local', true)).toBe('unlimited-by-codeon')
    expect(limitPolicyForProvider('openai', false)).toBe('provider-managed')
    expect(limitPolicyForProvider('codeon', false)).toBe('provider-managed')
    expect(limitPolicyForProvider('custom-foo', true)).toBe('unlimited-by-codeon')
  })
})

describe('local runtime receipt verification', () => {
  test('rejects a healthy engine that reports a different model file', async () => {
    const dir = tempDir()
    const modelPath = path.join(dir, 'model-a.gguf')
    const otherPath = path.join(dir, 'model-b.gguf')
    writeFileSync(modelPath, 'a')
    writeFileSync(otherPath, 'b')
    const port = await startServer((url) => {
      if (url === '/props') {
        return {
          status: 200,
          body: { model_path: otherPath, model_alias: 'Model-A-Q4' },
        }
      }
      return { status: 404, body: {} }
    })
    await expect(verifyLoadedModel(port, localModel(modelPath), path.join(dir, 'logs'))).rejects.toThrow(
      /different model file/i,
    )
  })

  test('rejects a matching model path with the wrong alias', async () => {
    const dir = tempDir()
    const modelPath = path.join(dir, 'model-a.gguf')
    writeFileSync(modelPath, 'a')
    const port = await startServer((url) => {
      if (url === '/props') {
        return {
          status: 200,
          body: { model_path: modelPath, model_alias: 'Something-Else' },
        }
      }
      return { status: 404, body: {} }
    })
    await expect(verifyLoadedModel(port, localModel(modelPath), path.join(dir, 'logs'))).rejects.toThrow(
      /wrong model alias/i,
    )
  })

  test('accepts matching /props and returns runtime-descriptor evidence', async () => {
    const dir = tempDir()
    const modelPath = path.join(dir, 'model-a.gguf')
    writeFileSync(modelPath, 'a')
    const port = await startServer((url) => {
      if (url === '/props') {
        return {
          status: 200,
          body: { model_path: modelPath, model_alias: 'Model-A-Q4' },
        }
      }
      return { status: 404, body: {} }
    })
    const result = await verifyLoadedModel(port, localModel(modelPath), path.join(dir, 'logs'))
    expect(result.method).toBe('props')
    expect(result.detail).toContain('model_path')
  })

  test('falls back to /v1/models plus the exact startup record, and fails closed without it', async () => {
    const dir = tempDir()
    const logDir = path.join(dir, 'logs')
    mkdirSync(logDir, { recursive: true })
    const modelPath = path.join(dir, 'model-a.gguf')
    writeFileSync(modelPath, 'a')
    const port = await startServer((url) => {
      if (url === '/props') return { status: 200, body: {} }
      if (url === '/v1/models') {
        return { status: 200, body: { data: [{ id: 'Model-A-Q4' }] } }
      }
      return { status: 404, body: {} }
    })
    await expect(verifyLoadedModel(port, localModel(modelPath), logDir)).rejects.toThrow(/did not confirm/i)
    writeFileSync(path.join(logDir, 'local-engine.log'), `[codeon] model=${modelPath}\n`, 'utf8')
    const result = await verifyLoadedModel(port, localModel(modelPath), logDir)
    expect(result.method).toBe('models')
    expect(result.detail).toBe('v1/models+startup-record')
  })

  test('rejects an engine whose /v1/models lists the wrong model', async () => {
    const dir = tempDir()
    const logDir = path.join(dir, 'logs')
    mkdirSync(logDir, { recursive: true })
    const modelPath = path.join(dir, 'model-a.gguf')
    writeFileSync(modelPath, 'a')
    writeFileSync(path.join(logDir, 'local-engine.log'), `[codeon] model=${modelPath}\n`, 'utf8')
    const port = await startServer((url) => {
      if (url === '/props') return { status: 200, body: {} }
      if (url === '/v1/models') {
        return { status: 200, body: { data: [{ id: 'Model-B-Q4' }] } }
      }
      return { status: 404, body: {} }
    })
    await expect(verifyLoadedModel(port, localModel(modelPath), logDir)).rejects.toThrow(/did not confirm/i)
  })
})
