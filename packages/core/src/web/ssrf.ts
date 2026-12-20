import dns from "node:dns"
import net from "node:net"
import { promisify } from "node:util"

export type HostLookup = (hostname: string) => Promise<string[]>
export type AddressPolicy = (ip: string) => boolean

export class SsrfError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SsrfError"
  }
}

const lookupAsync = promisify(dns.lookup)

export const defaultLookup: HostLookup = async (hostname) => {
  const results = await lookupAsync(hostname, { all: true, verbatim: true })
  return results.map((result) => result.address)
}

const parseIPv4 = (input: string): number | undefined => {
  const parts = input.split(".")
  if (parts.length !== 4) return
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return
    const octet = Number(part)
    if (octet > 255) return
    value = ((value << 8) | octet) >>> 0
  }
  return value >>> 0
}

const IPV4_BLOCKED: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
]

const inIPv4Range = (value: number, base: number, bits: number) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return ((value & mask) >>> 0) === ((base & mask) >>> 0)
}

const parseIPv6Groups = (input: string, allowIPv4Tail: boolean): number[] | undefined => {
  if (input === "") return []
  const parts = input.split(":")
  const groups: number[] = []
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]!
    if (part.includes(".")) {
      if (!allowIPv4Tail || index !== parts.length - 1) return
      const v4 = parseIPv4(part)
      if (v4 === undefined) return
      groups.push((v4 >>> 16) & 0xffff, v4 & 0xffff)
      continue
    }
    if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return
    groups.push(Number.parseInt(part, 16))
  }
  return groups
}

const parseIPv6 = (input: string): bigint | undefined => {
  let text = input
  const zone = text.indexOf("%")
  if (zone !== -1) text = text.slice(0, zone)
  if (text.length === 0) return
  const doubleColon = text.indexOf("::")
  if (doubleColon !== -1 && text.indexOf("::", doubleColon + 2) !== -1) return
  let groups: number[]
  if (doubleColon !== -1) {
    const left = parseIPv6Groups(text.slice(0, doubleColon), false)
    const right = parseIPv6Groups(text.slice(doubleColon + 2), true)
    if (!left || !right) return
    const missing = 8 - left.length - right.length
    if (missing < 1) return
    groups = [...left, ...Array.from({ length: missing }, () => 0), ...right]
  } else {
    const parsed = parseIPv6Groups(text, true)
    if (!parsed || parsed.length !== 8) return
    groups = parsed
  }
  let value = 0n
  for (const group of groups) value = (value << 16n) | BigInt(group)
  return value
}

const IPV6_BLOCKED: ReadonlyArray<readonly [bigint, number]> = [
  [0x0064ff9b000000000000000000000000n, 96],
  [0x0064ff9b000100000000000000000000n, 48],
  [0x01000000000000000000000000000000n, 64],
  [0x20010000000000000000000000000000n, 32],
  [0x20010db8000000000000000000000000n, 32],
  [0x20020000000000000000000000000000n, 16],
  [0x3fff0000000000000000000000000000n, 20],
  [0xfc000000000000000000000000000000n, 7],
  [0xfe800000000000000000000000000000n, 10],
  [0xfec00000000000000000000000000000n, 10],
  [0xff000000000000000000000000000000n, 8],
]

const inIPv6Range = (value: bigint, base: bigint, bits: number) => {
  const mask = bits === 0 ? 0n : ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - bits)) - 1n)
  return (value & mask) === (base & mask)
}

export function isBlockedAddress(ip: string): boolean {
  const host = unwrapHost(ip.trim())
  const family = net.isIP(host)
  if (family === 4) {
    const value = parseIPv4(host)
    if (value === undefined) return true
    return IPV4_BLOCKED.some(([base, bits]) => inIPv4Range(value, base, bits))
  }
  if (family === 6) {
    const value = parseIPv6(host)
    if (value === undefined) return true
    // IPv4-mapped addresses are checked as their embedded IPv4 address.
    if (inIPv6Range(value, 0x00000000000000000000ffff00000000n, 96)) {
      return isBlockedAddress(`${Number((value >> 24n) & 0xffn)}.${Number((value >> 16n) & 0xffn)}.${Number((value >> 8n) & 0xffn)}.${Number(value & 0xffn)}`)
    }
    // Allow global unicast (2000::/3) only, excluding special ranges.
    if (!inIPv6Range(value, 0x20000000000000000000000000000000n, 3)) return true
    return IPV6_BLOCKED.some(([base, bits]) => inIPv6Range(value, base, bits))
  }
  return true
}

export function unwrapHost(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) return hostname.slice(1, -1)
  return hostname
}

export function unreachableHostError(host: string): SsrfError {
  return new SsrfError(`Could not fetch "${host}": it does not resolve to a public address`)
}

export async function resolveAllowedAddresses(
  host: string,
  opts: { lookupHost?: HostLookup; isBlocked?: AddressPolicy } = {},
): Promise<string[]> {
  const lookupHost = opts.lookupHost ?? defaultLookup
  const isBlocked = opts.isBlocked ?? isBlockedAddress
  let addresses: string[]
  try {
    addresses = await lookupHost(host)
  } catch {
    throw unreachableHostError(host)
  }
  if (addresses.length === 0 || addresses.some((ip) => isBlocked(ip))) throw unreachableHostError(host)
  return addresses
}

export async function assertUrlAllowed(
  url: URL,
  opts: { lookupHost?: HostLookup; resolveDns?: boolean; isBlocked?: AddressPolicy } = {},
): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfError("Only http:// and https:// URLs are supported")
  }
  if (url.username || url.password) throw new SsrfError("URL must not include credentials")
  const host = unwrapHost(url.hostname)
  const isBlocked = opts.isBlocked ?? isBlockedAddress
  if (net.isIP(host) !== 0) {
    if (isBlocked(host)) throw new SsrfError(`Refusing to fetch private or reserved address: ${host}`)
    return
  }
  if (opts.resolveDns === false) return
  await resolveAllowedAddresses(host, { lookupHost: opts.lookupHost, isBlocked })
}
