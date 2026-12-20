#!/usr/bin/env node
// Dev helper: drive the running Electron renderer through Chrome DevTools Protocol.
// Usage: node scripts/cdp.mjs <screenshot|eval|text> [arg]
import fs from 'node:fs'

const [mode = 'text', arg] = process.argv.slice(2)
const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((item) => item.type === 'page')
if (!page) {
  console.error('No page target found on 127.0.0.1:9222')
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
let nextId = 1
const waiting = new Map()
ws.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data))
  if (message.id && waiting.has(message.id)) {
    const { resolve, reject } = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  }
})
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true })
  ws.addEventListener('error', reject, { once: true })
})

function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

await send('Runtime.enable')
await send('Page.enable')

if (mode === 'screenshot') {
  const result = await send('Page.captureScreenshot', { format: 'png' })
  const out = arg || process.env.TEMP + '/codeon-shot.png'
  fs.writeFileSync(out, Buffer.from(result.data, 'base64'))
  console.log(out)
} else if (mode === 'eval') {
  const result = await send('Runtime.evaluate', {
    expression: arg,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    console.error(JSON.stringify(result.exceptionDetails, null, 2))
    process.exitCode = 1
  } else {
    console.log(JSON.stringify(result.result?.value, null, 2))
  }
} else if (mode === 'text') {
  const result = await send('Runtime.evaluate', {
    expression: 'document.body.innerText',
    returnByValue: true,
  })
  console.log(result.result?.value ?? '')
}

ws.close()
