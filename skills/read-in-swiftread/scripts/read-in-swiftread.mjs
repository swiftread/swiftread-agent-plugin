#!/usr/bin/env node
// Read in SwiftRead: sends the text a person chose to SwiftRead and opens it
// in their browser through a short-lived reading link.
//
// Usage:
//   node read-in-swiftread.mjs --file notes.md [--title "Title"] [--format text|markdown] [--no-open]
//   some-command | node read-in-swiftread.mjs [--title "Title"] [--format text|markdown] [--no-open]
//
// Requirements: Node.js 18 or later. No npm dependencies.
//
// Privacy: the text goes only to SwiftRead (POST <api>/reading-handoffs) and is
// never printed, logged or put in a URL. The printed link carries a random
// token in its #fragment, so the text itself never appears in the link.
//
// Wire format (reading handoff contract v1):
//   POST /reading-handoffs  {"text": "...", "title": "...", "format": "markdown", "host": "agent_skill"}
//   201 {"contractVersion": 1, "url": "https://app.swiftread.com/extension/handoff#t=<43 chars>",
//        "expiresAt": "2026-01-01T12:30:00.000Z", "maxOpens": 5}
//   400 invalid_document | invalid_request, 404 disabled (or any 404), 413 body too large,
//   429 rate_limited (Retry-After header and retryAfterSeconds), 500 server_error.
//   Unknown codes are a generic failure.
//
// Exit codes: 0 link created, 2 input problem (nothing was sent), 3 SwiftRead
// not available right now, 4 too many requests, 1 any other failure.

import { spawn } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERSION = '1.0.0'

// Production API origin. SWIFTREAD_API_ORIGIN overrides it for tests.
export const DEFAULT_API_ORIGIN = 'https://mcp.swiftread.com'

// Mirrors SwiftRead's reading handoff contract v1 (see docs/reading-handoff-v1.md).
// SwiftRead's own tests run this script against the server's real validation,
// so a drift between these values and the server fails there.
export const CONTRACT_VERSION = 1
export const HOST = 'agent_skill'
export const CREATE_PATH = '/reading-handoffs'
export const READER_PATH = '/extension/handoff'
// The only reader origin this script opens (loopback only when the API is loopback, for tests).
export const READER_ORIGIN = 'https://app.swiftread.com'
export const MAX_TEXT_CHARS = 100_000
export const MAX_TITLE_CHARS = 200
export const MAX_FILE_BYTES = 1024 * 1024
export const FORMATS = ['text', 'markdown']
export const FILE_FORMATS = { '.md': 'markdown', '.markdown': 'markdown', '.txt': 'text' }

const REQUEST_TIMEOUT_MS = 30_000
const STDIN_IDLE_TIMEOUT_MS = 10_000
const OPENER_WAIT_MS = 5_000
const MAX_RESPONSE_BYTES = 64 * 1024
const TOKEN_FRAGMENT = /^#t=([A-Za-z0-9_-]{43})$/
// C0/C1 controls; titles are single-line labels (same rule as the contract).
// eslint-disable-next-line no-control-regex
const TITLE_CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/

export const EXIT = { ok: 0, failure: 1, input: 2, unavailable: 3, rateLimited: 4 }

/** An error whose message is safe to show: it never contains the person's text. */
export class CliError extends Error {
  constructor(message, exitCode = EXIT.failure) {
    super(message)
    this.exitCode = exitCode
  }
}

const inputError = (message) => new CliError(message, EXIT.input)

const HELP = `Read in SwiftRead ${VERSION}

Opens text or Markdown in SwiftRead through a link that works for 30 minutes.

Usage:
  node read-in-swiftread.mjs --file <path.md|path.txt> [options]
  <command that prints text> | node read-in-swiftread.mjs [options]

Options:
  --file <path>              UTF-8 .md or .txt file, up to 1 MiB
  --title <title>            Title shown in SwiftRead (one line, up to 200 characters)
  --format <text|markdown>   How to display the text (default: from the file
                             extension, or markdown for standard input)
  --no-open                  Print the link without opening a browser
  --help, --version

Text must be 1 to 100,000 characters. URLs, PDF and EPUB files are not supported.
`

/** Parses command-line arguments. Throws CliError (exit 2) on misuse. */
export function parseArgs(argv) {
  const options = { file: undefined, title: undefined, format: undefined, open: true, help: false, version: false }
  const takeValue = (index, name) => {
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--'))
      throw inputError(`${name} needs a value. Run with --help for usage.`)
    return value
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    // Accept both "--title value" and "--title=value".
    const [name, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const value = () => (inline !== undefined ? inline : takeValue(index++, name))
    switch (name) {
      case '--file':
        options.file = value()
        break
      case '--title':
        options.title = value()
        break
      case '--format': {
        const format = value()
        if (!FORMATS.includes(format)) throw inputError('--format must be "text" or "markdown".')
        options.format = format
        break
      }
      case '--no-open':
        options.open = false
        break
      case '--help':
      case '-h':
        options.help = true
        break
      case '--version':
        options.version = true
        break
      default:
        // Text is never accepted as an argument: process lists are visible to other programs.
        // Echo only option-shaped names, so a mistaken text argument is never printed.
        throw inputError(`Unknown option "${/^--?[A-Za-z][A-Za-z0-9-]{0,30}$/.test(name) ? name : '(text argument)'}". Pass text with --file or on standard input. Run with --help for usage.`)
    }
  }
  return options
}

/**
 * Validates the document exactly like SwiftRead's server does:
 * text is kept as is (no trimming), must contain a non-space character, be at
 * most 100,000 UTF-16 code units and contain no NUL. The title is trimmed.
 */
export function validateDocument({ text, title, format }) {
  if (typeof text !== 'string' || !text.trim())
    throw inputError('The text is empty. Choose the text you want to read and try again.')
  if (text.includes('\u0000'))
    throw inputError('The text contains a NUL character, so it looks like a binary file. SwiftRead opens plain text and Markdown only.')
  if (text.length > MAX_TEXT_CHARS)
    throw inputError(
      `The text is ${text.length.toLocaleString('en-US')} characters. SwiftRead opens up to ${MAX_TEXT_CHARS.toLocaleString('en-US')} characters at a time. Choose a shorter section and try again.`,
    )
  const cleanTitle = (title ?? '').trim()
  if (cleanTitle.length > MAX_TITLE_CHARS)
    throw inputError(`The title is longer than ${MAX_TITLE_CHARS} characters. Use a shorter title.`)
  if (TITLE_CONTROL_CHARS.test(cleanTitle))
    throw inputError('The title must be a single line without control characters.')
  if (!FORMATS.includes(format)) throw inputError('--format must be "text" or "markdown".')
  return { text, title: cleanTitle || undefined, format }
}

/** Turns a file name into a title: no extension, one line, at most 200 characters. */
export function titleFromFileName(filePath) {
  const base = path.basename(filePath, path.extname(filePath))
  const clean = base.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return clean.slice(0, MAX_TITLE_CHARS).trim() || undefined
}

const decodeUtf8 = (bytes) => {
  try {
    // fatal: invalid UTF-8 is an error, not replacement characters. A leading BOM is dropped.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw inputError('The text is not valid UTF-8. SwiftRead opens UTF-8 .txt and .md files only.')
  }
}

const tooLargeMessage = 'The text is larger than 1 MiB. Choose a smaller file or a section of it.'

/** Reads all of standard input, failing instead of waiting forever when nothing arrives. */
export function readStdin(stream, { maxBytes = MAX_FILE_BYTES, idleTimeoutMs = STDIN_IDLE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let timer
    const finish = (error, value) => {
      clearTimeout(timer)
      stream.removeListener('data', onData)
      stream.removeListener('end', onEnd)
      stream.removeListener('error', onError)
      if (error) {
        stream.destroy?.()
        reject(error)
      } else resolve(value)
    }
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(
        () => finish(inputError('No text arrived on standard input. Pass a file with --file <path> or pipe the text in.')),
        idleTimeoutMs,
      )
    }
    const onData = (chunk) => {
      total += chunk.length
      if (total > maxBytes) return finish(inputError(tooLargeMessage))
      chunks.push(Buffer.from(chunk))
      arm()
    }
    const onEnd = () => finish(null, Buffer.concat(chunks))
    const onError = () => finish(new CliError('Could not read standard input.', EXIT.input))
    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', onError)
    arm()
    stream.resume?.()
  })
}

/** Reads the chosen text from --file or standard input. */
export async function readInput(options, { stdin, readFileImpl = readFile, statImpl = stat } = {}) {
  if (options.file !== undefined) {
    const extension = path.extname(options.file).toLowerCase()
    const fileFormat = FILE_FORMATS[extension]
    if (!fileFormat && !(extension === '' && options.format))
      throw inputError(
        extension
          ? `This file type (${extension}) is not supported. This command opens UTF-8 .txt and .md files only.`
          : 'This file has no .txt or .md extension. Rename it, or pass --format text or --format markdown.',
      )
    let info
    try {
      info = await statImpl(options.file)
    } catch (error) {
      throw inputError(`Could not read the file (${error?.code ?? 'unknown error'}). Check the path and try again.`)
    }
    if (!info.isFile()) throw inputError('The --file path is not a file.')
    if (info.size > MAX_FILE_BYTES) throw inputError(tooLargeMessage)
    let bytes
    try {
      bytes = await readFileImpl(options.file)
    } catch (error) {
      throw inputError(`Could not read the file (${error?.code ?? 'unknown error'}). Check the path and try again.`)
    }
    if (bytes.length > MAX_FILE_BYTES) throw inputError(tooLargeMessage)
    return {
      text: decodeUtf8(bytes),
      format: options.format ?? fileFormat,
      title: options.title ?? titleFromFileName(options.file),
    }
  }
  if (!stdin || stdin.isTTY)
    throw inputError('No text to send. Pass a file with --file <path> or pipe the text on standard input.')
  const bytes = await readStdin(stdin)
  if (bytes.length === 0)
    throw inputError('No text to send. Pass a file with --file <path> or pipe the text on standard input.')
  // Assistant answers are usually Markdown; plain text must be explicit (contract default).
  return { text: decodeUtf8(bytes), format: options.format ?? 'markdown', title: options.title }
}

const isLoopbackHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'

/** Resolves the API origin: HTTPS, or HTTP only on this machine, with no path, query or credentials. */
export function resolveApiOrigin(env = {}) {
  const raw = (env.SWIFTREAD_API_ORIGIN ?? '').trim() || DEFAULT_API_ORIGIN
  let url
  try {
    url = new URL(raw)
  } catch {
    throw inputError('SWIFTREAD_API_ORIGIN is not a valid URL.')
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))
  if (!secure || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw inputError('SWIFTREAD_API_ORIGIN must be an https:// origin with no path (http:// is allowed only for localhost).')
  return url.origin
}

/** The JSON body for POST /reading-handoffs. */
export function buildCreateBody(document) {
  return {
    text: document.text,
    ...(document.title ? { title: document.title } : {}),
    format: document.format,
    host: HOST,
  }
}

/**
 * Accepts only the production reader link, character for character:
 * https://app.swiftread.com/extension/handoff#t=<43 base64url characters>.
 * The one exception is a loopback reader origin when the API itself is loopback
 * (local tests). Anything else is refused rather than printed or opened, so a
 * hostile or broken server cannot make the opener run something else.
 */
export function validateReaderUrl(value, apiOrigin) {
  if (typeof value !== 'string') return null
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const token = TOKEN_FRAGMENT.exec(url.hash)?.[1]
  if (!token) return null
  const loopbackApi = isLoopbackHost(new URL(apiOrigin).hostname)
  const loopbackReader = (url.protocol === 'http:' || url.protocol === 'https:') && isLoopbackHost(url.hostname)
  if (url.origin !== READER_ORIGIN && !(loopbackApi && loopbackReader)) return null
  // Exact text: no userinfo, port spelling, query, extra fragment or alternate case.
  const canonical = `${url.origin}${READER_PATH}#t=${token}`
  return value === canonical ? canonical : null
}

const parseRetryAfter = (header, body, now) => {
  if (Number.isFinite(body?.retryAfterSeconds) && body.retryAfterSeconds > 0) return body.retryAfterSeconds
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds > 0) return seconds
  const date = Date.parse(header)
  return Number.isFinite(date) && date > now ? Math.ceil((date - now) / 1000) : undefined
}

const minutesText = (seconds) => {
  const minutes = Math.max(1, Math.ceil(seconds / 60))
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`
}

const updateHint = 'Update the skill (for example with "npx skills update") and try again.'

/**
 * Interprets the create response. Server messages are never printed: every
 * message below is written here, so nothing the server echoes can reach output.
 */
export function interpretCreateResponse({ status, headers = {}, bodyText = '' }, { apiOrigin, now = Date.now() } = {}) {
  let body
  try {
    body = bodyText ? JSON.parse(bodyText) : undefined
  } catch {
    body = undefined
  }
  if (status >= 200 && status < 300) {
    if (!body || typeof body !== 'object')
      throw new CliError(`SwiftRead sent an unexpected answer. Try again in a minute. If it keeps happening, ${updateHint.toLowerCase()}`)
    if (body.contractVersion !== CONTRACT_VERSION)
      throw new CliError(`SwiftRead answered in a newer format than this skill understands. ${updateHint}`)
    const url = validateReaderUrl(body.url, apiOrigin)
    const expiresAt = Date.parse(body.expiresAt)
    if (!url || !Number.isFinite(expiresAt))
      throw new CliError(`SwiftRead sent a link this skill does not recognize, so it was not opened. ${updateHint}`)
    return {
      url,
      expiresAt: new Date(expiresAt).toISOString(),
      maxOpens: Number.isInteger(body.maxOpens) && body.maxOpens > 0 ? body.maxOpens : undefined,
    }
  }
  const code = typeof body?.error === 'string' ? body.error : undefined
  // A body over the server's size limit (1 MB, more than 100,000 characters normally need).
  if (status === 413)
    throw new CliError('SwiftRead could not accept this much text in one request. Choose a shorter passage and try again.', EXIT.input)
  if (status === 404 || code === 'disabled')
    throw new CliError('Opening text in SwiftRead is not available right now. Nothing was saved. Try again later.', EXIT.unavailable)
  if (status === 429 || code === 'rate_limited') {
    const wait = parseRetryAfter(headers['retry-after'], body, now)
    throw new CliError(
      `SwiftRead received too many texts in a short time. Try again in ${wait ? minutesText(wait) : 'a few minutes'}.`,
      EXIT.rateLimited,
    )
  }
  if (code === 'expired') throw new CliError('The link expired. Run the command again to make a new link.')
  if (code === 'exhausted')
    throw new CliError('The link was opened the maximum number of times. Run the command again to make a new link.')
  if (code === 'invalid_document')
    throw new CliError(`SwiftRead could not accept this text. It must be plain text or Markdown up to ${MAX_TEXT_CHARS.toLocaleString('en-US')} characters.`, EXIT.input)
  if (code === 'invalid_request') throw new CliError(`SwiftRead did not accept the request. ${updateHint}`)
  if (status >= 500) throw new CliError('SwiftRead had a problem creating the link. Try again in a minute.')
  throw new CliError(`SwiftRead could not create the link (HTTP ${status}). Try again in a minute.`)
}

/** Sends the create request. The body is the only place the text goes. */
export async function createHandoff(document, { apiOrigin, fetchImpl = globalThis.fetch, timeoutMs = REQUEST_TIMEOUT_MS, now = () => Date.now() } = {}) {
  if (typeof fetchImpl !== 'function') throw new CliError('This Node.js version has no fetch. Use Node.js 18 or later.')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response
  try {
    response = await fetchImpl(`${apiOrigin}${CREATE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': `read-in-swiftread/${VERSION} node/${process.versions.node}`,
      },
      body: JSON.stringify(buildCreateBody(document)),
      // A redirect would resend the text somewhere else; refuse it.
      redirect: 'error',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    if (controller.signal.aborted)
      throw new CliError(`SwiftRead did not answer within ${Math.round(timeoutMs / 1000)} seconds. Try again in a minute.`)
    throw new CliError(
      'Could not reach SwiftRead. Check the internet connection. If this agent runs commands in a sandbox, run this command again with network access allowed.',
    )
  }
  let bodyText = ''
  try {
    bodyText = await readLimitedText(response)
  } catch {
    bodyText = ''
  } finally {
    clearTimeout(timer)
  }
  const headers = { 'retry-after': response.headers?.get?.('retry-after') ?? undefined }
  return interpretCreateResponse({ status: response.status, headers, bodyText }, { apiOrigin, now: now() })
}

async function readLimitedText(response) {
  if (!response.body?.getReader) return (await response.text()).slice(0, MAX_RESPONSE_BYTES)
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {})
      break
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')
}

/**
 * Picks the platform's opener, or a reason not to open: --no-open, CI, a remote
 * (SSH) session where a browser would open on the wrong machine, or Linux
 * without a display.
 */
export function chooseOpener({ platform = process.platform, env = {}, open = true } = {}) {
  if (!open) return { skip: 'no-open' }
  if (env.CI) return { skip: 'no-display' }
  if (env.SSH_CONNECTION || env.SSH_TTY) return { skip: 'remote' }
  if (platform === 'darwin') return { command: 'open', args: [] }
  // rundll32 passes the link to the default browser as one argument. No command
  // interpreter (cmd.exe) is involved, so nothing in a link can run as a command.
  if (platform === 'win32') {
    const systemRoot = env.SystemRoot || env.SYSTEMROOT || env.windir
    const command = systemRoot ? path.win32.join(systemRoot, 'System32', 'rundll32.exe') : 'rundll32.exe'
    return { command, args: ['url.dll,FileProtocolHandler'] }
  }
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return { command: 'xdg-open', args: [] }
  return { skip: 'no-display' }
}

/** Runs the opener directly (never through a shell) and waits briefly to learn whether it worked. */
export function openUrl(url, opener, { spawnImpl = spawn, waitMs = OPENER_WAIT_MS } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawnImpl(opener.command, [...opener.args, url], {
        stdio: 'ignore',
        detached: process.platform !== 'win32',
        shell: false,
        windowsHide: true,
      })
    } catch {
      resolve(false)
      return
    }
    let settled = false
    const settle = (opened) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.unref?.()
      resolve(opened)
    }
    // Some openers stay running while the browser starts; assume success then.
    const timer = setTimeout(() => settle(true), waitMs)
    child.once('error', () => settle(false))
    child.once('exit', (code) => settle(code === 0))
  })
}

const BROWSER_LINES = {
  opened: 'Opened the link in the browser.',
  'no-open': 'The browser was not opened (--no-open). Share the link so the person can open it.',
  'no-display': 'No display was found, so the link was not opened here. Share the link so the person can open it.',
  remote: 'This is a remote session, so the link was not opened here. Share the link so the person can open it on their own device.',
  failed: 'The browser could not be opened automatically. Share the link so the person can open it.',
}

/** The whole command. Returns an exit code; never writes the text anywhere but the request body. */
export async function run({
  argv = process.argv.slice(2),
  env = process.env,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  platform = process.platform,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  readFileImpl = readFile,
  statImpl = stat,
  now = () => Date.now(),
} = {}) {
  try {
    const options = parseArgs(argv)
    if (options.help) {
      stdout.write(HELP)
      return EXIT.ok
    }
    if (options.version) {
      stdout.write(`${VERSION}\n`)
      return EXIT.ok
    }
    // Configuration and input are checked before any network call.
    const apiOrigin = resolveApiOrigin(env)
    const input = await readInput(options, { stdin, readFileImpl, statImpl })
    const document = validateDocument(input)
    const handoff = await createHandoff(document, { apiOrigin, fetchImpl, now })

    const minutes = Math.max(1, Math.round((Date.parse(handoff.expiresAt) - now()) / 60_000))
    const opens = handoff.maxOpens ? ` It works up to ${handoff.maxOpens} times.` : ''
    // The link comes first and in one write, so "| head -1" still shows it.
    stdout.write(
      `Link: ${handoff.url}\nYour text is ready in SwiftRead. Open the link within ${minutes} minute${minutes === 1 ? '' : 's'} (it expires at ${handoff.expiresAt}).${opens}\n`,
    )

    const opener = chooseOpener({ platform, env, open: options.open })
    const outcome = opener.skip ?? ((await openUrl(handoff.url, opener, { spawnImpl })) ? 'opened' : 'failed')
    stdout.write(`${BROWSER_LINES[outcome]}\n`)
    return EXIT.ok
  } catch (error) {
    // Only CliError messages are printed; they are written in this file and never include the text.
    const message = error instanceof CliError ? error.message : 'Something went wrong while creating the link. Try again in a minute.'
    stderr.write(`read-in-swiftread: ${message}\n`)
    return error instanceof CliError ? error.exitCode : EXIT.failure
  }
}

// Run when executed directly. realpath handles installs that symlink the skill folder.
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()

if (isMain) {
  // Agents often pipe output through "head". A closed pipe is not a failure: the link was created.
  // Windows can report the same thing as EOF.
  for (const stream of [process.stdout, process.stderr])
    stream.on('error', (error) => {
      if (!['EPIPE', 'EOF', 'ERR_STREAM_DESTROYED'].includes(error?.code)) process.exitCode = EXIT.failure
    })
  run().then((code) => {
    process.exitCode = code
  })
}
