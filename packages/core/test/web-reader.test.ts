import { describe, expect, test } from "bun:test"
import { validatingLookup } from "@codeon/core/web/pinned-fetch"
import { readUrl } from "@codeon/core/web/read-url"
import { assertUrlAllowed, isBlockedAddress, resolveAllowedAddresses, SsrfError } from "@codeon/core/web/ssrf"

describe("web reader SSRF protection", () => {
  test("blocks private, loopback, link-local, metadata, and IPv4-mapped addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.4.2",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:169.254.169.254",
      "2001:0000:4136:e378:8000:63bf:3fff:fdd2",
      "2002:7f00:1::1",
    ]) {
      expect(isBlockedAddress(address)).toBe(true)
    }
    for (const address of ["8.8.8.8", "93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isBlockedAddress(address)).toBe(false)
    }
  })

  test("rejects unsupported schemes, credentials in URLs, and private literal hosts", async () => {
    await expect(assertUrlAllowed(new URL("ftp://example.com/file"))).rejects.toBeInstanceOf(SsrfError)
    await expect(assertUrlAllowed(new URL("https://user:pass@example.com/"))).rejects.toThrow(/credentials/)
    await expect(assertUrlAllowed(new URL("http://127.0.0.1/admin"))).rejects.toThrow(/private or reserved/)
    await expect(assertUrlAllowed(new URL("http://[::1]/"))).rejects.toThrow(/private or reserved/)
    await expect(assertUrlAllowed(new URL("https://93.184.216.34/"))).resolves.toBeUndefined()
  })

  test("rejects hostnames that resolve to a private address", async () => {
    const lookupHost = async (host: string) => (host === "public.example" ? ["93.184.216.34"] : ["10.0.0.7"])
    await expect(
      assertUrlAllowed(new URL("https://public.example/"), { lookupHost }),
    ).resolves.toBeUndefined()
    await expect(
      assertUrlAllowed(new URL("https://internal.example/"), { lookupHost }),
    ).rejects.toBeInstanceOf(SsrfError)
    await expect(resolveAllowedAddresses("internal.example", { lookupHost })).rejects.toThrow(
      /does not resolve to a public address/,
    )
    await expect(
      resolveAllowedAddresses("mixed.example", { lookupHost: async () => ["93.184.216.34", "127.0.0.1"] }),
    ).rejects.toBeInstanceOf(SsrfError)
  })

  test("pins DNS lookups to validated public addresses", async () => {
    const privateError = await new Promise<Error | undefined>((resolve) => {
      validatingLookup({ lookupHost: async () => ["10.0.0.1"] })(
        "internal.example",
        {} as never,
        (error) => resolve(error ?? undefined),
      )
    })
    expect(privateError).toBeInstanceOf(Error)
    expect(String(privateError?.message)).toContain("does not resolve to a public address")

    const publicResult = await new Promise<{ address: string | unknown; error: Error | null }>((resolve) => {
      validatingLookup({ lookupHost: async () => ["93.184.216.34"] })(
        "public.example",
        { all: true } as never,
        (error, address) =>
          resolve({ address, error: error instanceof Error ? error : error ? new Error(String(error)) : null }),
      )
    })
    expect(publicResult.error).toBeNull()
    expect(publicResult.address).toEqual([{ address: "93.184.216.34", family: 4 }])
  })
})

describe("readUrl", () => {
  const htmlResponse = (html: string, url = "https://example.com/page") => async () =>
    new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    })

  test("extracts readable article text, title, description, and date while dropping scripts and navigation", async () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>Overtonight - Profile</title>
          <meta name="description" content="Artist profile">
          <meta property="article:published_time" content="2026-01-02T03:04:05Z">
        </head>
        <body>
          <nav>Menu links</nav>
          <header>Site header</header>
          <article>
            <h1>Overtonight</h1>
            <p>Overtonight is an indiecore artist.</p>
            <script>window.evil = true</script>
            <style>.hidden { display: none }</style>
          </article>
          <footer>Footer</footer>
        </body>
      </html>`
    const result = await readUrl({ url: "https://example.com/page", fetch: htmlResponse(html) })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.title).toBe("Overtonight - Profile")
    expect(result.description).toBe("Artist profile")
    expect(result.publishDate).toBe("2026-01-02T03:04:05Z")
    expect(result.text).toContain("Overtonight is an indiecore artist.")
    expect(result.text).not.toContain("Menu links")
    expect(result.text).not.toContain("Site header")
    expect(result.text).not.toContain("window.evil")
    expect(result.text).not.toContain("display: none")
    expect(result.text).not.toContain("Footer")
  })

  test("pretty prints JSON and truncates long text", async () => {
    const json = await readUrl({
      url: "https://example.com/data.json",
      fetch: async () =>
        new Response(JSON.stringify({ b: 1, a: [2, 3] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    })
    expect(json.ok).toBe(true)
    if (json.ok) expect(json.text).toContain('"b": 1')

    const long = await readUrl({
      url: "https://example.com/long",
      max_chars: 1_000,
      fetch: async () =>
        new Response(`<html><body><p>${"word ".repeat(1_000)}</p></body></html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    })
    expect(long.ok).toBe(true)
    if (long.ok) {
      expect(long.truncated).toBe(true)
      expect(long.text).toContain("[Content truncated]")
    }
  })

  test("rejects unsupported content types and non-success statuses", async () => {
    const image = await readUrl({
      url: "https://example.com/image.png",
      fetch: async () =>
        new Response("png", { status: 200, headers: { "content-type": "image/png" } }),
    })
    expect(image.ok).toBe(false)
    if (!image.ok) expect(image.error).toContain("Unsupported content type")

    const missing = await readUrl({
      url: "https://example.com/missing",
      fetch: async () => new Response("not found", { status: 404 }),
    })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error).toContain("404")
  })

  test("checks every redirect target for private addresses", async () => {
    const result = await readUrl({
      url: "https://public.example/start",
      lookupHost: async (host) => (host === "public.example" ? ["93.184.216.34"] : ["10.0.0.9"]),
      resolveDns: true,
      fetch: async () => new Response(null, { status: 302, headers: { location: "http://internal.example/secret" } }),
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain("does not resolve to a public address")
  })

  test("blocks private DNS results before any fetch happens", async () => {
    let fetched = false
    const result = await readUrl({
      url: "https://internal.example/",
      lookupHost: async () => ["10.0.0.3"],
      resolveDns: true,
      fetch: async () => {
        fetched = true
        return new Response("secret", { status: 200, headers: { "content-type": "text/plain" } })
      },
    })
    expect(result.ok).toBe(false)
    expect(fetched).toBe(false)
  })
})
