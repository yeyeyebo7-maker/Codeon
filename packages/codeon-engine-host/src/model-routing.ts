import { appendFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

export type ModelRef = { providerID: string; id: string; variant?: string }

export type RuntimeInfo = {
  kind: 'local' | 'provider'
  enginePath?: string
  engineName?: string
  modelPath?: string
  modelBuild?: string
  alias?: string
  instanceId: string
  pid?: number
  port?: number
  startedAt?: number
}

export type RuntimeReceipt = {
  requested: ModelRef
  resolved: ModelRef
  runtime: RuntimeInfo
  verification: 'runtime-descriptor' | 'provider-request' | 'failed'
  verifiedAt: number
  fallback: false
}

export type LimitPolicy = 'unlimited-by-codeon' | 'provider-managed' | 'unknown'

export function normalizeModelRef(input: any): ModelRef | null {
  if (!input || typeof input !== 'object') return null
  const providerID = typeof input.providerID === 'string' ? input.providerID : ''
  const id = typeof input.id === 'string' ? input.id : ''
  if (!providerID || !id) return null
  const variant = typeof input.variant === 'string' && input.variant ? input.variant : undefined
  return variant ? { providerID, id, variant } : { providerID, id }
}

export function canonicalModelKey(ref: Pick<ModelRef, 'providerID' | 'id' | 'variant'>): string {
  return `${ref.providerID}/${ref.id}${ref.variant ? `@${ref.variant}` : ''}`
}

export function sameModelIdentity(left: ModelRef, right: Pick<ModelRef, 'providerID' | 'id'>): boolean {
  return left.providerID === right.providerID && left.id === right.id
}

export function sameModelRef(left: ModelRef | null | undefined, right: ModelRef | null | undefined): boolean {
  if (!left || !right) return false
  return sameModelIdentity(left, right) && (left.variant ?? 'default') === (right.variant ?? 'default')
}

export function providerReceipt(requested: ModelRef, resolved: ModelRef): RuntimeReceipt {
  return {
    requested,
    resolved,
    runtime: {
      kind: 'provider',
      alias: canonicalModelKey(resolved),
      instanceId: randomUUID(),
      startedAt: Date.now(),
    },
    verification: 'provider-request',
    verifiedAt: Date.now(),
    fallback: false,
  }
}

export function localReceipt(
  requested: ModelRef,
  resolved: ModelRef,
  runtime: Omit<RuntimeInfo, 'kind'>,
): RuntimeReceipt {
  return {
    requested,
    resolved,
    runtime: { kind: 'local', ...runtime },
    verification: 'runtime-descriptor',
    verifiedAt: Date.now(),
    fallback: false,
  }
}

export function localModelBuild(model: { fileName: string; quantization: string | null }): string {
  return `${model.fileName} (${model.quantization ?? 'unknown quantization'})`
}

export function limitPolicyForProvider(providerID: string, custom: boolean): LimitPolicy {
  if (custom || providerID === 'custom-codeon-local') return 'unlimited-by-codeon'
  if (providerID === 'ollama' || providerID === 'lmstudio' || providerID === 'vllm') return 'unlimited-by-codeon'
  if (providerID === 'custom') return 'unknown'
  return 'provider-managed'
}

type RoutingRecord = Record<string, unknown>

/** Append structured model-routing diagnostics. Callers pass metadata only, never prompts or credentials. */
export class RoutingLog {
  private readonly file: string

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'logs', 'model-routing.log')
  }

  write(record: RoutingRecord): void {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true })
      appendFileSync(this.file, `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`, 'utf8')
    } catch {
      // Diagnostics must not break inference.
    }
  }
}
