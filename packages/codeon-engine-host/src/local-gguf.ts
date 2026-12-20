export type GgufKind = 'model' | 'adapter' | 'imatrix' | 'projector' | 'shard' | 'draft' | 'unknown'

export type GgufMetadata = {
  version: number
  tensorCount: number
  metadataKvCount: number
  architecture: string | null
  name: string | null
  quantization: string | null
  contextLength: number | null
  embeddingLength: number | null
  blockCount: number | null
  fileType: number | null
  modelType: string | null
  raw: Record<string, string | number | boolean | string[]>
}

export type GgufClassification = {
  runnable: boolean
  kind: GgufKind
  label: string
  message: string
}

export type GgufSplitPart = {
  prefix: string
  index: number
  total: number
  indexText: string
  totalText: string
  suffix: string
}

const GGUF_MAGIC = 0x46554747 // "GGUF" little-endian

const FILE_TYPES: Record<number, string> = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  4: 'Q4_2 (removed)',
  5: 'Q4_3 (removed)',
  6: 'Q5_0',
  7: 'Q5_1',
  8: 'Q8_0',
  9: 'Q8_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'IQ3_XXS',
  22: 'IQ1_S',
  23: 'IQ4_NL',
  24: 'IQ3_S',
  25: 'IQ2_S',
  26: 'IQ4_XS',
  27: 'I8',
  28: 'I16',
  29: 'I32',
  30: 'I64',
  31: 'F64',
  32: 'IQ1_M',
  33: 'BF16',
  34: 'Q4_0_4_4',
  35: 'Q4_0_4_8',
  36: 'Q4_0_8_8',
  37: 'TQ1_0',
  38: 'TQ2_0',
  39: 'IQ4_NL_4_4',
  40: 'IQ4_NL_4_8',
  41: 'IQ4_NL_8_8',
}

export class GgufParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GgufParseError'
  }
}

class Reader {
  offset = 0
  constructor(private readonly buf: Buffer) {}

  ensure(n: number): void {
    if (this.offset + n > this.buf.length) throw new GgufParseError('GGUF metadata is truncated.')
  }

  u8(): number {
    this.ensure(1)
    const v = this.buf.readUInt8(this.offset)
    this.offset += 1
    return v
  }

  i8(): number {
    this.ensure(1)
    const v = this.buf.readInt8(this.offset)
    this.offset += 1
    return v
  }

  u16(): number {
    this.ensure(2)
    const v = this.buf.readUInt16LE(this.offset)
    this.offset += 2
    return v
  }

  i16(): number {
    this.ensure(2)
    const v = this.buf.readInt16LE(this.offset)
    this.offset += 2
    return v
  }

  u32(): number {
    this.ensure(4)
    const v = this.buf.readUInt32LE(this.offset)
    this.offset += 4
    return v
  }

  i32(): number {
    this.ensure(4)
    const v = this.buf.readInt32LE(this.offset)
    this.offset += 4
    return v
  }

  f32(): number {
    this.ensure(4)
    const v = this.buf.readFloatLE(this.offset)
    this.offset += 4
    return v
  }

  u64(): bigint {
    this.ensure(8)
    const v = this.buf.readBigUInt64LE(this.offset)
    this.offset += 8
    return v
  }

  i64(): bigint {
    this.ensure(8)
    const v = this.buf.readBigInt64LE(this.offset)
    this.offset += 8
    return v
  }

  f64(): number {
    this.ensure(8)
    const v = this.buf.readDoubleLE(this.offset)
    this.offset += 8
    return v
  }

  string(): string {
    const len = Number(this.u64())
    if (!Number.isSafeInteger(len) || len < 0 || len > 16 * 1024 * 1024) {
      throw new GgufParseError('GGUF string length is invalid.')
    }
    this.ensure(len)
    const v = this.buf.toString('utf8', this.offset, this.offset + len)
    this.offset += len
    return v
  }

  value(type: number, depth = 0): string | number | boolean | string[] {
    if (depth > 4) throw new GgufParseError('GGUF array nesting is too deep.')
    switch (type) {
      case 0:
        return this.u8()
      case 1:
        return this.i8()
      case 2:
        return this.u16()
      case 3:
        return this.i16()
      case 4:
        return this.u32()
      case 5:
        return this.i32()
      case 6:
        return this.f32()
      case 7:
        return this.u8() !== 0
      case 8:
        return this.string()
      case 9: {
        const elemType = this.u32()
        const count = Number(this.u64())
        if (!Number.isSafeInteger(count) || count < 0 || count > 1_000_000) {
          throw new GgufParseError('GGUF array length is invalid.')
        }
        const out: string[] = []
        const limit = Math.min(count, 64)
        for (let i = 0; i < count; i++) {
          const v = this.value(elemType, depth + 1)
          if (i < limit) out.push(Array.isArray(v) ? v.join(', ') : String(v))
        }
        return out
      }
      case 10:
        return Number(this.u64())
      case 11:
        return Number(this.i64())
      case 12:
        return this.f64()
      default:
        throw new GgufParseError(`Unknown GGUF metadata value type ${type}.`)
    }
  }
}

export function parseGgufBuffer(buf: Buffer): GgufMetadata {
  if (buf.length < 24) throw new GgufParseError('File is too small to be a GGUF model.')
  const reader = new Reader(buf)
  const magic = reader.u32()
  if (magic !== GGUF_MAGIC) throw new GgufParseError('Not a GGUF file (missing GGUF header).')
  const version = reader.u32()
  if (version < 1 || version > 3) throw new GgufParseError(`Unsupported GGUF version ${version}.`)
  const tensorCount = Number(reader.u64())
  const metadataKvCount = Number(reader.u64())
  if (!Number.isSafeInteger(tensorCount) || !Number.isSafeInteger(metadataKvCount)) {
    throw new GgufParseError('GGUF header counts are invalid.')
  }
  const raw: Record<string, string | number | boolean | string[]> = {}
  let architecture: string | null = null
  let name: string | null = null
  let modelType: string | null = null
  let fileType: number | null = null
  let contextLength: number | null = null
  let embeddingLength: number | null = null
  let blockCount: number | null = null

  for (let i = 0; i < metadataKvCount; i++) {
    const key = reader.string()
    const type = reader.u32()
    const value = reader.value(type)
    raw[key] = value
    if (key === 'general.architecture' && typeof value === 'string') architecture = value
    if (key === 'general.name' && typeof value === 'string') name = value
    if (key === 'general.type' && typeof value === 'string') modelType = value
    if (key === 'general.file_type' && typeof value === 'number') fileType = value
    if (key.endsWith('.context_length') && typeof value === 'number') contextLength = value
    if (key.endsWith('.embedding_length') && typeof value === 'number') embeddingLength = value
    if (key.endsWith('.block_count') && typeof value === 'number') blockCount = value
  }

  return {
    version,
    tensorCount,
    metadataKvCount,
    architecture,
    name,
    quantization: fileType !== null ? (FILE_TYPES[fileType] ?? `type ${fileType}`) : null,
    contextLength,
    embeddingLength,
    blockCount,
    fileType,
    modelType,
    raw,
  }
}

export function parseSplitPart(fileName: string): GgufSplitPart | null {
  const normalized = fileName.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  const match = /^(.*)-(\d+)-of-(\d+)(\.gguf)$/i.exec(base)
  if (!match) return null
  const index = Number(match[2])
  const total = Number(match[3])
  if (!Number.isFinite(index) || !Number.isFinite(total) || index < 1 || total < 1) return null
  return {
    prefix: match[1] ?? '',
    index,
    total,
    indexText: match[2] ?? '',
    totalText: match[3] ?? '',
    suffix: match[4] ?? '.gguf',
  }
}

export function splitPartName(part: GgufSplitPart, index: number): string {
  return `${part.prefix}-${String(index).padStart(part.indexText.length, '0')}-of-${part.totalText}${part.suffix}`
}

export function isAuxiliaryGgufPath(fileName: string): boolean {
  const normalized = fileName.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  if (/(^|\/)mtp(\/|$)/i.test(normalized) || /(^|[-_./])(mtp|dflash)([-_.]|$)/i.test(base)) return true
  if (/^draft[-_]/i.test(base)) return true
  if (/mmproj|projector/i.test(base)) return true
  if (/(^|[^a-z])(lora|adapter)/i.test(base)) return true
  if (/imatrix/i.test(base)) return true
  return false
}

/** Classify a GGUF file by its name, used before download. */
export function classifyGgufFileName(fileName: string): GgufClassification {
  const normalized = fileName.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? fileName
  const split = parseSplitPart(base)
  if (split) {
    return {
      runnable: false,
      kind: 'shard',
      label: 'Split model',
      message: `Part ${split.index} of ${split.total} of a split GGUF model.`,
    }
  }
  if (/(^|\/)mtp(\/|$)/i.test(normalized) || /(^|[-_./])(mtp|dflash)([-_.]|$)/i.test(base) || /^draft[-_]/i.test(base)) {
    return {
      runnable: false,
      kind: 'draft',
      label: 'Draft head',
      message: 'Speculative draft or MTP head, not a standalone chat model.',
    }
  }
  if (/mmproj|projector/i.test(base)) {
    return { runnable: false, kind: 'projector', label: 'Vision projector', message: 'Vision projector file, not a chat model.' }
  }
  if (/(^|[^a-z])(lora|adapter)/i.test(base)) {
    return { runnable: false, kind: 'adapter', label: 'LoRA adapter', message: 'LoRA adapter, not a full model. It needs a base model.' }
  }
  if (/imatrix/i.test(base)) {
    return { runnable: false, kind: 'imatrix', label: 'Imatrix file', message: 'Calibration data for quantization, not a model.' }
  }
  return { runnable: true, kind: 'model', label: 'Standalone model', message: 'Ready to download and run.' }
}

/**
 * Decide whether a GGUF file is a standalone chat model or an auxiliary file.
 * Split models are runnable only when every part is present.
 */
export function classifyGguf(
  metadata: GgufMetadata | null,
  fileName?: string,
  options: { splitComplete?: boolean } = {},
): GgufClassification {
  if (!metadata) {
    return {
      runnable: false,
      kind: 'unknown',
      label: 'Not a readable GGUF',
      message: 'Codeon could not read GGUF metadata for this file, so it cannot run as a model.',
    }
  }
  const raw = metadata.raw ?? {}
  const rawType = String(metadata.modelType ?? raw['general.type'] ?? '').toLowerCase().trim()
  const keys = Object.keys(raw)
  const arch = (metadata.architecture ?? '').toLowerCase()
  const splitPart = fileName ? parseSplitPart(fileName) : null

  if (splitPart && splitPart.index > 1) {
    return {
      runnable: false,
      kind: 'shard',
      label: 'Split shard',
      message: 'This is another part of a split GGUF model. Codeon loads the model from its first part.',
    }
  }
  const rawSplitCount = Number(raw['split.count'] ?? splitPart?.total ?? 0)
  if (rawSplitCount > 1) {
    if (splitPart && splitPart.index === 1 && options.splitComplete) {
      return {
        runnable: true,
        kind: 'model',
        label: 'Split model',
        message: `Ready to run. All ${splitPart.total} parts are present.`,
      }
    }
    return {
      runnable: false,
      kind: 'shard',
      label: 'Split model',
      message:
        'This file is part of a split GGUF model. Download all parts or choose a single-file quant instead.',
    }
  }
  if (/^(draft|mtp|dflash)/.test(rawType)) {
    return {
      runnable: false,
      kind: 'draft',
      label: 'Draft head',
      message: 'This is a speculative draft or MTP head. It is not a standalone chat model.',
    }
  }

  const adapterKeys = keys.some((k) => k === 'adapter.type' || k === 'adapter.lora.alpha' || k.startsWith('adapter.'))
  if (/^(adapter|lora)/.test(rawType) || adapterKeys) {
    return {
      runnable: false,
      kind: 'adapter',
      label: 'LoRA adapter',
      message: 'This is a LoRA adapter, not a full model. Download a standalone chat model instead.',
    }
  }
  const imatrixKeys = keys.some((k) => k.startsWith('imatrix.'))
  if (/imatrix/.test(rawType) || imatrixKeys) {
    return {
      runnable: false,
      kind: 'imatrix',
      label: 'Imatrix file',
      message: 'This is an importance-matrix calibration file, not a model.',
    }
  }
  if (
    /^(mmproj|projector|clip)/.test(rawType) ||
    arch === 'clip' ||
    typeof raw['clip.projector_type'] === 'string' ||
    (keys.some((k) => k.startsWith('clip.')) && !arch.includes('llama'))
  ) {
    return {
      runnable: false,
      kind: 'projector',
      label: 'Vision projector',
      message: 'This is a vision projector (mmproj) file, not a standalone chat model.',
    }
  }
  if (!metadata.architecture || metadata.tensorCount <= 0) {
    return {
      runnable: false,
      kind: 'unknown',
      label: 'Not a runnable model',
      message: `${fileName ? `“${fileName}”` : 'This file'} has no model architecture or tensors.`,
    }
  }
  return {
    runnable: true,
    kind: 'model',
    label: 'Standalone model',
    message: 'Ready to run with the local engine.',
  }
}

export function quantizationFromFileName(fileName: string): string | null {
  const m = fileName.match(/(IQ\d+_[A-Z0-9_]+|UD-IQ\d+_[A-Z0-9_]+|Q\d+_K_(?:XXL|XL|S|M|L)|Q\d+_K|Q\d+_\d|Q\d+_[01]|BF16|F16|F32)/i)
  if (!m) return null
  const value = m[1]!.toUpperCase()
  return value.startsWith('UD-') ? value.slice(3) : value
}

/** True for quantizations too compressed for reliable answers (Q2 and below). */
export function isLowQualityQuant(quant: string | null | undefined): boolean {
  const value = String(quant ?? '').toUpperCase().replace(/^UD-/, '')
  return /^(?:IQ[12]|Q[12])(?:_|$)/.test(value)
}

export function parameterCountB(fileName: string): number | null {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName
  const withoutQuant = base.replace(/(IQ\d+_[A-Z0-9_]+|Q\d+_K_(?:XXL|XL|S|M|L)|Q\d+_K|Q\d+_\d|Q\d+_[01]|BF16|F16|F32)/gi, ' ')
  const match = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*[bB](?![a-zA-Z0-9])/.exec(withoutQuant)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 && value < 2000 ? value : null
}

/**
 * Estimate the memory needed to run a GGUF file with a 16K context.
 * The file size gives the weights; the rest covers runtime buffers and KV cache.
 */
export function estimateRunMemory(sizeBytes: number, fileName: string): {
  weightsGb: number
  contextGb: number
  requiredGb: number
  paramsB: number | null
} {
  const weightsGb = Math.max(0, sizeBytes) / 1024 ** 3
  const paramsB = parameterCountB(fileName)
  const contextGb = paramsB ? Math.min(5, Math.max(0.3, paramsB * 0.22)) : 0.8
  const requiredGb = weightsGb * 1.06 + 0.7 + contextGb
  return {
    weightsGb: Math.round(weightsGb * 100) / 100,
    contextGb: Math.round(contextGb * 100) / 100,
    requiredGb: Math.round(requiredGb * 10) / 10,
    paramsB,
  }
}

export function sanitizeModelFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() || 'model.gguf'
  const cleaned = base
    .replace(/[^a-zA-Z0-9._()\-+ ]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'model.gguf'
  return /\.gguf$/i.test(cleaned) ? cleaned : `${cleaned}.gguf`
}

export function sanitizeRelativeGgufPath(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('\0')) return null
  const segments = normalized.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null
  if (!/\.gguf$/i.test(normalized)) return null
  return segments.join('/')
}
