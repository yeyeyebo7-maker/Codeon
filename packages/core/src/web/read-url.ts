import { pinnedFetch } from "./pinned-fetch.js"
import { assertUrlAllowed } from "./ssrf.js"
import type { AddressPolicy, HostLookup } from "./ssrf.js"

export const DEFAULT_MAX_CHARS = 20_000
export const MAX_RESPONSE_BYTES = 2_000_000
export const FETCH_TIMEOUT_MS = 20_000
export const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const USER_AGENT = "Mozilla/5.0 (compatible; CodeonResearchBot/1.0)"

export type ReadUrlResult =
  | {
      readonly ok: true
      readonly url: string
      readonly finalUrl: string
      readonly status: number
      readonly contentType?: string
      readonly title?: string
      readonly description?: string
      readonly publishDate?: string
      readonly text: string
      readonly truncated: boolean
    }
  | { readonly ok: false; readonly url: string; readonly error: string }

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

function failure(url: string, error: string): ReadUrlResult {
  return { ok: false, url, error }
}

const getHeader = (headers: Headers, name: string) => headers.get(name) ?? undefined

async function readResponseBody(response: Response, maxBytes: number): Promise<string> {
  const contentLength = getHeader(response.headers, "content-length")
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(`Response is too large (${contentLength} bytes)`)
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxBytes) throw new Error(`Response is too large (${buffer.byteLength} bytes)`)
    return new TextDecoder().decode(buffer)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    totalBytes += value.byteLength
    if (totalBytes > maxBytes) {
      await reader.cancel()
      throw new Error(`Response exceeded ${maxBytes} bytes`)
    }
    chunks.push(value)
  }
  const body = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    copy: "(c)",
    hellip: "...",
    gt: ">",
    lt: "<",
    mdash: "-",
    middot: "*",
    nbsp: " ",
    ndash: "-",
    quot: '"',
    rsquo: "'",
  }
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body[0] === "#") {
      const isHex = body[1]?.toLowerCase() === "x"
      const value = Number.parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10)
      return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity
    }
    return named[body] ?? entity
  })
}

function normalizeText(text: string): string {
  return text
    .replace(/\r/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim()
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, " ")

function extractFirstMatch(html: string, pattern: RegExp): string | undefined {
  const match = html.match(pattern)
  if (!match?.[1]) return undefined
  return normalizeText(decodeHtmlEntities(stripTags(match[1])))
}

function removeElement(html: string, tagName: string): string {
  return html.replace(new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, "gi"), "\n")
}

function extractElementContents(html: string, tagName: string): string[] {
  const matches = html.matchAll(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "gi"))
  return Array.from(matches, (match) => match[1]).filter(Boolean) as string[]
}

function selectReadableHtml(html: string): string {
  for (const tagName of ["article", "main"] as const) {
    const candidates = extractElementContents(html, tagName)
    if (candidates.length > 0) {
      return candidates.reduce((best, candidate) =>
        stripTags(candidate).length > stripTags(best).length ? candidate : best,
      )
    }
  }
  return html
}

function extractMetaContent(html: string, name: string): string | undefined {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const patterns = [
    new RegExp(`<meta\\b(?=[^>]*(?:name|property)=["']${escapedName}["'])(?=[^>]*content=["']([^"']*)["'])[^>]*>`, "i"),
    new RegExp(`<meta\\b(?=[^>]*content=["']([^"']*)["'])(?=[^>]*(?:name|property)=["']${escapedName}["'])[^>]*>`, "i"),
  ]
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match?.[1]) return normalizeText(decodeHtmlEntities(match[1]))
  }
  return undefined
}

function extractHtml(html: string): { title?: string; description?: string; publishDate?: string; text: string } {
  const title = extractFirstMatch(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i)
  const description = extractMetaContent(html, "description") ?? extractMetaContent(html, "og:description")
  const publishDate = extractMetaContent(html, "article:published_time") ?? extractMetaContent(html, "date")
  let readable = html.replace(/<!--[\s\S]*?-->/g, "\n").replace(/<!doctype[^>]*>/gi, "\n")
  for (const tagName of [
    "script",
    "style",
    "svg",
    "canvas",
    "iframe",
    "noscript",
    "nav",
    "header",
    "footer",
    "form",
    "button",
    "select",
  ]) {
    readable = removeElement(readable, tagName)
  }
  readable = selectReadableHtml(readable)
  readable = readable
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|main|aside|li|tr|td|th|h[1-6]|blockquote|pre)>/gi, "\n")
    .replace(/<(li|tr|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
  return { title, description, publishDate, text: normalizeText(decodeHtmlEntities(readable)) }
}

function extractMarkdownFrontmatter(body: string): { title?: string; description?: string; text: string } {
  const match = body.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/)
  if (!match) return { text: normalizeText(decodeHtmlEntities(body)) }
  const frontmatter = match[1]!
  const getValue = (key: "title" | "description") => {
    const valueMatch = frontmatter.match(new RegExp(`^${key}:\\s*(?:"([^"]*)"|'([^']*)'|(.+))\\s*$`, "m"))
    return normalizeText(decodeHtmlEntities(valueMatch?.[1] ?? valueMatch?.[2] ?? valueMatch?.[3] ?? ""))
  }
  return {
    title: getValue("title") || undefined,
    description: getValue("description") || undefined,
    text: normalizeText(decodeHtmlEntities(body.slice(match[0].length))),
  }
}

function isSupportedContentType(contentType: string): boolean {
  return /^(text\/|application\/(json|[^;\s/]+\+json|xhtml\+xml|xml|rss\+xml|atom\+xml)\b)/i.test(contentType)
}

function extractTextByContentType(
  contentType: string,
  body: string,
): { title?: string; description?: string; publishDate?: string; text: string } {
  const lower = contentType.toLowerCase()
  if (lower.includes("text/html") || lower.includes("application/xhtml")) return extractHtml(body)
  if (lower.includes("application/json") || lower.includes("+json")) {
    try {
      return { text: JSON.stringify(JSON.parse(body), null, 2) }
    } catch {
      return { text: normalizeText(body) }
    }
  }
  if (lower.includes("text/markdown")) return extractMarkdownFrontmatter(body)
  return { text: normalizeText(body) }
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: `${text.slice(0, maxChars).trimEnd()}\n\n[Content truncated]`, truncated: true }
}

export async function readUrl({
  url,
  max_chars = DEFAULT_MAX_CHARS,
  fetch: customFetch,
  lookupHost,
  isBlocked,
  resolveDns = customFetch === undefined,
  signal,
}: {
  url: string
  max_chars?: number
  fetch?: FetchLike
  lookupHost?: HostLookup
  isBlocked?: AddressPolicy
  resolveDns?: boolean
  signal?: AbortSignal
}): Promise<ReadUrlResult> {
  const limit = Math.min(50_000, Math.max(1_000, max_chars))
  const fetchImpl: FetchLike =
    customFetch ??
    ((input, init) =>
      pinnedFetch(String(input), {
        headers: init?.headers as Record<string, string> | undefined,
        signal: init?.signal ?? undefined,
        ...(lookupHost ? { lookupHost } : {}),
        ...(isBlocked ? { isBlocked } : {}),
      }))
  if (signal?.aborted) return failure(url, "Cancelled")
  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    return failure(url, "Invalid URL")
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const onExternalAbort = () => controller.abort()
  signal?.addEventListener("abort", onExternalAbort, { once: true })

  try {
    let currentUrl = parsedUrl
    let response: Response
    for (let redirects = 0; ; redirects++) {
      try {
        await assertUrlAllowed(currentUrl, {
          ...(lookupHost ? { lookupHost } : {}),
          ...(isBlocked ? { isBlocked } : {}),
          resolveDns,
        })
      } catch (error) {
        return failure(url, error instanceof Error ? error.message : "Blocked URL")
      }
      response = await fetchImpl(currentUrl.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8",
          "accept-language": "en-US,en;q=0.9",
          "user-agent": USER_AGENT,
        },
      })
      if (!REDIRECT_STATUSES.has(response.status)) break
      const location = getHeader(response.headers, "location")
      if (!location) break
      await response.body?.cancel().catch(() => {})
      if (redirects >= MAX_REDIRECTS) return failure(url, `Too many redirects (>${MAX_REDIRECTS})`)
      try {
        currentUrl = new URL(location, currentUrl)
      } catch {
        return failure(url, `Invalid redirect location: ${location}`)
      }
    }

    if (!response.ok) return failure(url, `Failed to fetch URL: ${response.status} ${response.statusText}`)
    const contentType = getHeader(response.headers, "content-type") ?? ""
    if (contentType && !isSupportedContentType(contentType)) {
      return failure(url, `Unsupported content type: ${contentType || "unknown"}`)
    }
    const body = await readResponseBody(response, MAX_RESPONSE_BYTES)
    const extracted = extractTextByContentType(contentType, body)
    const truncated = truncateText(extracted.text, limit)
    if (!truncated.text) return failure(url, "No readable text found at URL")
    return {
      ok: true,
      url,
      finalUrl: response.url || currentUrl.toString(),
      status: response.status,
      ...(contentType ? { contentType } : {}),
      ...(extracted.title ? { title: extracted.title } : {}),
      ...(extracted.description ? { description: extracted.description } : {}),
      ...(extracted.publishDate ? { publishDate: extracted.publishDate } : {}),
      text: truncated.text,
      truncated: truncated.truncated,
    }
  } catch (error) {
    const isAbort = error instanceof Error && error.name === "AbortError"
    return failure(
      url,
      isAbort
        ? signal?.aborted
          ? "Cancelled"
          : `Timed out after ${FETCH_TIMEOUT_MS} ms`
        : error instanceof Error
          ? error.message
          : "Unknown error",
    )
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", onExternalAbort)
  }
}
