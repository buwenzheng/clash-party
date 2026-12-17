#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import WebSocket from 'ws'

const DEFAULT_PORTS = [9222, 9229, 9223, 9224, 9225, 9226, 9227, 9228, 9230]
const SECRET_KEY = /token|password|secret|authorization|cookie/i

function usage() {
  return `Usage:
  node scripts/cdp-electron.mjs status
  node scripts/cdp-electron.mjs invoke <channel> [args...]
  node scripts/cdp-electron.mjs hash <#/route>
  node scripts/cdp-electron.mjs screenshot [out/mcp/name.png]
  node scripts/cdp-electron.mjs eval <javascript>

Options:
  --floating   attach to Clash Party Floating instead of the main window
  --raw        print invoke results without redacting tokens/passwords
  --no-show    skip showMainWindow before screenshot

Env:
  CDP_PORT     force a debugging port; otherwise probe 9222, then 9229+`
}

function parseArgs(argv) {
  const flags = new Set()
  const rest = []
  for (const item of argv) {
    if (item === '--floating' || item === '--raw' || item === '--no-show' || item === '--help') {
      flags.add(item)
    } else {
      rest.push(item)
    }
  }
  return { flags, rest }
}

function parseInvokeArg(value) {
  if (value === 'true') return true
  if (value === 'false') return false
  if (value === 'null') return null
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value)
  if (
    (value.startsWith('{') && value.endsWith('}')) ||
    (value.startsWith('[') && value.endsWith(']'))
  ) {
    return JSON.parse(value)
  }
  return value
}

function redact(value) {
  if (Array.isArray(value)) return value.map((item) => redact(item))
  if (value && typeof value === 'object') {
    const next = {}
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key) && typeof item === 'string' && item) {
        next[key] = `[redacted:${item.length}]`
      } else {
        next[key] = redact(item)
      }
    }
    return next
  }
  return value
}

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
  if (!response.ok) throw new Error(`${url} -> ${response.status}`)
  return response.json()
}

function isElectronVersion(version) {
  const ua = String(version?.['User-Agent'] || version?.Browser || '')
  return /Electron\//i.test(ua)
}

function classifyPage(page) {
  const url = String(page.url || '')
  const title = String(page.title || '')
  if (url.startsWith('devtools://') || title === 'DevTools') return 'devtools'
  if (url.includes('floating.html') || title.includes('Floating')) return 'floating'
  if (title.includes('Clash Party') && url.includes('localhost')) return 'main'
  return 'other'
}

function summarizePages(pages) {
  return pages.map((page) => ({
    kind: classifyPage(page),
    title: page.title,
    url: page.url
  }))
}

async function probePort(port) {
  try {
    const version = await fetchJson(`http://127.0.0.1:${port}/json/version`)
    const pages = await fetchJson(`http://127.0.0.1:${port}/json`)
    return { port, version, pages, electron: isElectronVersion(version) }
  } catch {
    return null
  }
}

async function resolveEndpoint() {
  const forced = process.env.CDP_PORT ? Number(process.env.CDP_PORT) : null
  const ports = forced ? [forced] : DEFAULT_PORTS
  const found = []
  for (const port of ports) {
    const result = await probePort(port)
    if (!result) continue
    found.push(result)
    if (result.electron) return result
  }
  const details = found
    .map(
      (item) =>
        `${item.port}: ${item.version?.['User-Agent'] || item.version?.Browser || 'unknown'} (${item.electron ? 'electron' : 'not-electron'})`
    )
    .join('; ')
  throw new Error(
    `No Clash Party Electron CDP endpoint found. ${details || 'No debugger answered on probed ports.'}`
  )
}

function selectPage(pages, floating) {
  const wanted = floating ? 'floating' : 'main'
  const page = pages.find((item) => classifyPage(item) === wanted && item.webSocketDebuggerUrl)
  if (!page) {
    throw new Error(
      `No ${wanted} page found. Targets: ${JSON.stringify(summarizePages(pages), null, 2)}`
    )
  }
  return page
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  let nextId = 0
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      const onMessage = (raw) => {
        const message = JSON.parse(String(raw))
        if (message.id !== id) return
        ws.off('message', onMessage)
        if (message.error) reject(new Error(JSON.stringify(message.error)))
        else resolve(message.result)
      }
      ws.on('message', onMessage)
      ws.send(JSON.stringify({ id, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')
  return { ws, send }
}

async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (result.exceptionDetails) {
    const text =
      result.exceptionDetails.exception?.description ||
      result.exceptionDetails.text ||
      'evaluate failed'
    throw new Error(text)
  }
  return result.result.value
}

async function invoke(send, channel, args) {
  const result = await evaluate(
    send,
    `(async () => {
      const value = await window.electron.ipcRenderer.invoke(${JSON.stringify(channel)}, ...${JSON.stringify(args)})
      if (value && typeof value === 'object' && 'invokeError' in value) {
        return { invokeError: String(value.invokeError) }
      }
      return value
    })()`
  )
  if (result && typeof result === 'object' && 'invokeError' in result) {
    throw new Error(`IPC ${channel} failed: ${result.invokeError}`)
  }
  return result
}

async function main() {
  const { flags, rest } = parseArgs(process.argv.slice(2))
  const command = rest[0]
  if (!command || flags.has('--help')) {
    console.log(usage())
    process.exit(command ? 0 : 1)
  }

  const endpoint = await resolveEndpoint()
  const page = selectPage(endpoint.pages, flags.has('--floating'))
  const session = await connect(page)

  try {
    if (command === 'status') {
      const config = await invoke(session.send, 'getAppConfig', [true])
      const output = {
        port: endpoint.port,
        browser: endpoint.version.Browser,
        userAgent: endpoint.version['User-Agent'],
        page: { title: page.title, url: page.url, kind: classifyPage(page) },
        pages: summarizePages(endpoint.pages),
        app: {
          operationMode: config.operationMode,
          modeSelected: config.modeSelected,
          language: config.language,
          mcpEnabled: config.mcpEnabled === true
        }
      }
      console.log(JSON.stringify(flags.has('--raw') ? output : redact(output), null, 2))
      return
    }

    if (command === 'invoke') {
      const channel = rest[1]
      if (!channel) throw new Error('invoke requires a channel name')
      const args = rest.slice(2).map(parseInvokeArg)
      const result = await invoke(session.send, channel, args)
      console.log(JSON.stringify(flags.has('--raw') ? result : redact(result), null, 2))
      return
    }

    if (command === 'hash') {
      const hash = rest[1]
      if (!hash) throw new Error('hash requires a route like #/settings')
      const current = await evaluate(
        session.send,
        `(() => { location.hash = ${JSON.stringify(hash)}; return location.hash })()`
      )
      await new Promise((resolve) => setTimeout(resolve, 400))
      const after = await evaluate(session.send, 'location.hash')
      console.log(JSON.stringify({ hash: after || current }, null, 2))
      return
    }

    if (command === 'screenshot') {
      if (!flags.has('--floating') && !flags.has('--no-show')) {
        await invoke(session.send, 'showMainWindow', [])
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
      const target = rest[1] || path.join('out', 'mcp', `cdp-${Date.now()}.png`)
      await mkdir(path.dirname(target), { recursive: true })
      const shot = await session.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(target, Buffer.from(shot.data, 'base64'))
      const hash = await evaluate(session.send, 'location.hash')
      console.log(JSON.stringify({ path: target, hash, title: page.title, url: page.url }, null, 2))
      return
    }

    if (command === 'eval') {
      const source = rest.slice(1).join(' ')
      if (!source) throw new Error('eval requires JavaScript source')
      const result = await evaluate(session.send, source)
      console.log(JSON.stringify(flags.has('--raw') ? result : redact(result), null, 2))
      return
    }

    throw new Error(`Unknown command: ${command}\n${usage()}`)
  } finally {
    session.ws.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
