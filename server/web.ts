// The robots' only way to read the web. It runs on the host, so it assumes both the robot that
// asks and the page that answers may be hostile: it can only GET, sends nothing about the user,
// and only ever connects to public addresses that it has checked itself.
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import type { LookupFunction } from 'node:net'
import os from 'node:os'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import zlib from 'node:zlib'
import { Readability } from '@mozilla/readability'
import ipaddr from 'ipaddr.js'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'

export interface Page { url: string; title: string; text: string; links: string[]; truncated: boolean }

/** The message is shown to the robot. */
export class WebRefused extends Error {}

/** For tests only. Leaving it out gives the safe defaults. */
export interface TestSeam {
  /** Replaces DNS. Its answers are still checked. */
  resolve?: (hostname: string) => Promise<string[]>
  /** Where to really connect, once the addresses have passed every check. */
  reroute?: { address: string; port: number }
  timeoutMs?: number
}

const TIMEOUT_MS = 20_000
const MAX_BYTES = 3 * 1024 * 1024
const MAX_TEXT = 40_000
const MAX_LINKS = 300
const MAX_URL = 2048
const MAX_REDIRECTS = 5

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; PageReader/1.0)',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,text/plain;q=0.8',
  'Accept-Encoding': 'gzip, br',
}

export async function readPage(
  url: string,
  opts: { allowed: (url: string) => boolean; signal?: AbortSignal; request?: TestSeam },
): Promise<Page> {
  const { signal, request: seam = {} } = opts
  signal?.throwIfAborted()

  let current = checkUrl(url)
  if (!opts.allowed(current.href) && !opts.allowed(url)) {
    throw new WebRefused(
      'You can only open an address that came up in a search, was linked from a page you have read, or was given to you by the boss. Find this page by searching first.',
    )
  }

  const stop = new AbortController()
  const timeoutMs = seam.timeoutMs ?? TIMEOUT_MS
  const timer = setTimeout(
    () => stop.abort(new WebRefused(`${current.hostname} took longer than ${timeoutMs / 1000} seconds, so I gave up.`)),
    timeoutMs,
  )
  const cancel = () => stop.abort(signal?.reason)
  signal?.addEventListener('abort', cancel, { once: true })

  try {
    for (let redirects = 0; ; redirects++) {
      const addresses = await orAbort(publicAddresses(current, seam), stop.signal)
      const response = await get(current, addresses, seam, stop.signal)
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.destroy()
        if (redirects >= MAX_REDIRECTS) throw new WebRefused(`That page redirected more than ${MAX_REDIRECTS} times.`)
        current = checkUrl(location, current)
        continue
      }
      try {
        if (status < 200 || status > 299) {
          throw new WebRefused(`${current.hostname} answered with status ${status} ${http.STATUS_CODES[status] ?? ''}`.trim() + '.')
        }
        const type = contentType(response)
        const bytes = await readBody(response)
        return await orAbort(extractInWorker({ bytes, type, url: current.href }, stop.signal), stop.signal)
      } finally {
        response.destroy()
      }
    }
  } catch (error) {
    // Once stopped, whatever broke is only a symptom of stopping.
    if (stop.signal.aborted) throw stop.signal.reason
    if (error instanceof WebRefused) throw error
    const code = (error as NodeJS.ErrnoException)?.code
    throw new WebRefused(`Could not read ${current.hostname}${code ? ` (${code})` : ''}.`, { cause: error })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    stop.abort()
  }
}

/** The form `links` and `Page.url` use and `allowed` is asked about: normalised, no fragment. Undefined if it could never be opened. */
export function cleanUrl(url: string, base?: string | URL): string | undefined {
  try {
    return checkUrl(url, base).href
  } catch {
    return undefined
  }
}

function checkUrl(input: string, base?: string | URL): URL {
  const url = URL.parse(input, base)
  if (!url) throw new WebRefused('That is not a complete web address. It should look like https://example.com/page.')
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebRefused(`Only http and https pages can be read, not ${url.protocol}`)
  }
  if (url.username || url.password) throw new WebRefused('Addresses containing a username or password are not allowed.')
  if (url.port) throw new WebRefused(`Only the standard web ports are allowed, not port ${url.port}.`)
  url.hash = ''
  return url
}

// ---- Addresses

/** True only for an address on the public internet that is not on one of this machine's own networks. */
export function isPublicAddress(address: string, own = ownNetworks()): boolean {
  if (!isIP(address) || address.includes('%')) return false
  let ip = ipaddr.process(address) // unwraps ::ffff:a.b.c.d
  if (ip.kind() === 'ipv6' && ip.match(ipaddr.parseCIDR('64:ff9b::/96'))) {
    ip = ipaddr.fromByteArray(ip.toByteArray().slice(12)) // NAT64: judge the IPv4 address inside
  }
  // Only 2000::/3 is handed out as global unicast. 6to4 and Teredo tunnels are inside it but have
  // their own range names, so they fail the next check whatever they embed.
  if (ip.kind() === 'ipv6' && !ip.match(ipaddr.parseCIDR('2000::/3'))) return false
  if (ip.range() !== 'unicast') return false
  return !own.some((network) => network[0].kind() === ip.kind() && ip.match(network))
}

type Network = [ipaddr.IPv4 | ipaddr.IPv6, number]

/** Home devices often have globally routable IPv6 addresses, which no list of private ranges catches. */
export function ownNetworks(interfaces = os.networkInterfaces()): Network[] {
  return Object.values(interfaces).flatMap((list) => list ?? []).flatMap((entry): Network[] => {
    if (!entry.cidr) return []
    const [ip, bits] = ipaddr.parseCIDR(entry.cidr)
    // A home is usually given a /56 or smaller and splits it into several /64s.
    return [[ip, ip.kind() === 'ipv6' ? Math.min(bits, 56) : bits]]
  })
}

async function publicAddresses(url: URL, seam: TestSeam): Promise<string[]> {
  const host = bareHost(url)
  let addresses: string[]
  if (isIP(host)) addresses = [host]
  else {
    try {
      addresses = seam.resolve
        ? await seam.resolve(host)
        : (await dns.lookup(host, { all: true, order: 'verbatim' })).map((entry) => entry.address)
    } catch {
      addresses = []
    }
    if (!addresses.length) throw new WebRefused(`There is no website called ${host}, or it cannot be found right now.`)
  }
  const own = ownNetworks()
  if (!addresses.every((address) => isPublicAddress(address, own))) {
    throw new WebRefused(`${host} is on a private network, not the public web, so it cannot be opened.`)
  }
  return addresses
}

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')

// ---- Request

function get(url: URL, addresses: string[], seam: TestSeam, signal: AbortSignal): Promise<IncomingMessage> {
  const targets = (seam.reroute ? [seam.reroute.address] : addresses).map((address) => ({ address, family: isIP(address) }))
  // Hands the socket the addresses already checked, so the name is never looked up a second time.
  // Node skips this for IP-literal hosts, where the host is itself the address that was checked.
  const lookup: LookupFunction = (_host, options, callback) => {
    if (options.all) callback(null, targets)
    else callback(null, targets[0].address, targets[0].family)
  }
  const host = bareHost(url)
  const secure = url.protocol === 'https:'
  const { request, Agent } = secure ? https : http
  return new Promise((resolve, reject) => {
    request({
      method: 'GET',
      hostname: host,
      port: seam.reroute?.port ?? (secure ? 443 : 80),
      path: url.pathname + url.search,
      headers: { Host: url.host, ...HEADERS },
      // Its own agent, so there are no shared sockets and no proxy taken from the environment.
      agent: new Agent({ keepAlive: false, autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 1000 }),
      lookup,
      signal,
      ...(secure && { servername: isIP(host) ? '' : host, rejectUnauthorized: true }),
    }).on('response', resolve).on('error', reject).end()
  })
}

function contentType(response: IncomingMessage): string {
  const type = response.headers['content-type'] ?? ''
  const name = type.split(';')[0].trim().toLowerCase()
  if (!/^(text\/(html|plain|xml|json)|application\/(xhtml\+xml|xml|json|[\w.-]+\+(xml|json)))$/.test(name)) {
    throw new WebRefused(`That address is not a readable page: its content type is ${name.slice(0, 100) || 'not stated'}. Only HTML, plain text, JSON and XML can be read.`)
  }
  return type
}

async function readBody(response: IncomingMessage): Promise<Uint8Array> {
  const encoding = (response.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip' ? zlib.createGunzip()
    : encoding === 'deflate' ? zlib.createInflate()
    : encoding === 'br' ? zlib.createBrotliDecompress()
    : undefined
  if (!decoder && encoding !== 'identity') throw new WebRefused(`That page is compressed in a way I cannot read (${encoding.slice(0, 50)}).`)
  // The pipeline callback is only there because errors arrive through the loop below.
  const body: Readable = decoder ? pipeline(response, decoder, () => {}) : response
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.length
    if (size > MAX_BYTES) throw new WebRefused(`That page is too big to read (over ${MAX_BYTES / 1024 / 1024} MB).`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function orAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    work.then(resolve, reject)
  })
}

// ---- Extraction
// Parsing is synchronous, and a crafted page can make it take minutes or gigabytes. In a worker it
// can be killed, and the rest of the office keeps running.

interface Job { bytes: Uint8Array; type: string; url: string }

function extractInWorker(job: Job, signal: AbortSignal): Promise<Page> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { readPageJob: job },
      execArgv: ['--disable-warning=ExperimentalWarning'],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    })
    const kill = () => void worker.terminate()
    signal.addEventListener('abort', kill, { once: true })
    const failed = (cause?: unknown) => reject(new WebRefused('That page is too broken or complicated to read.', { cause }))
    worker.once('message', (page: Page) => { resolve(page); kill() })
    worker.once('error', failed)
    worker.once('exit', () => failed())
  })
}

function extract({ bytes, type, url }: Job): Page {
  const source = decode(bytes, type)
  const { title, text, links } = /html/i.test(type.split(';')[0]) ? fromHtml(source, url) : fromText(source, url)
  return {
    url,
    title: oneLine(title) || url,
    text: text.slice(0, MAX_TEXT).toWellFormed(),
    links: uniqueLinks(links, url),
    truncated: text.length > MAX_TEXT,
  }
}

function decode(bytes: Uint8Array, type: string): string {
  const start = Buffer.from(bytes.subarray(0, 2048)).toString('latin1')
  const bom = start.startsWith('\xef\xbb\xbf') ? 'utf-8' : start.startsWith('\xff\xfe') ? 'utf-16le' : start.startsWith('\xfe\xff') ? 'utf-16be' : undefined
  const header = /charset\s*=\s*["']?([\w:.-]+)/i.exec(type)?.[1]
  const inside = (/<meta[^>]*?charset\s*=\s*["']?([\w:.-]+)/i.exec(start) ?? /^\s*<\?xml[^>]*?encoding\s*=\s*["']([\w:.-]+)/i.exec(start))?.[1]
  // A document whose own label could be read as ASCII is not UTF-16, whatever it says.
  for (const label of [bom, header, inside && !/^utf-?16/i.test(inside) ? inside : undefined]) {
    if (!label) continue
    try {
      return new TextDecoder(label).decode(bytes)
    } catch { /* unknown label: try the next */ }
  }
  return new TextDecoder().decode(bytes)
}

interface Extracted { title: string; text: string; links: Iterable<string> }

function fromText(source: string, url: string): Extracted {
  const title = /<title[^>]*>\s*(?:<!\[CDATA\[)?([^<\]]+)/i.exec(source)?.[1] ?? url
  const links = source.replaceAll('\\/', '/').match(/https?:\/\/[^\s"'<>\\)\]}]+/gi) ?? []
  return { title, text: source, links: links.map((link) => link.replace(/[.,;:!?]+$/, '').replaceAll('&amp;', '&')) }
}

function fromHtml(source: string, url: string): Extracted {
  // linkedom does not supply the <html> and <body> that HTML lets authors leave out.
  const complete = /<html[\s>]/i.test(source) && /<body[\s>]/i.test(source)
  const { document } = parseHTML(complete ? source : `<!doctype html><html><head></head><body>${source}</body></html>`)

  const base = cleanUrl(document.querySelector('base[href]')?.getAttribute('href') ?? '', url) ?? url
  const metadata = readMetadata(document)
  document.querySelectorAll('script:not([type="application/ld+json"]), style, iframe, frame, object, embed, template, svg, canvas')
    .forEach((element) => element.remove())
  const everyLink: string[] = []
  for (const link of document.querySelectorAll('a')) {
    link.removeAttribute('title')
    const href = URL.parse((link.getAttribute('href') ?? '').trim(), base)
    if (href?.protocol === 'http:' || href?.protocol === 'https:') {
      link.setAttribute('href', href.href)
      everyLink.push(href.href)
    } else link.removeAttribute('href')
  }

  // Their links are kept above. A footer inside an article may hold its sources, so that one stays.
  document.querySelectorAll('nav, footer').forEach((element) => {
    if (element.nodeName === 'NAV' || !element.closest('article, main, blockquote')) element.remove()
  })
  const body = document.body.innerHTML
  const bodyLength = visibleLength(document.body.textContent)
  let article: ReturnType<Readability['parse']> = null
  try {
    article = new Readability(document as unknown as Document).parse()
  } catch { /* fall back to the body */ }
  // On a front page or a list, Readability tends to pick one small box and lose the rest.
  const articleLength = visibleLength(article?.textContent)
  const isMain = articleLength * (articleLength < 1500 ? 2 : 10) >= bodyLength
  const main = article?.content && isMain ? article.content : body

  const facts = [
    ['Published', article?.publishedTime || metadata.published],
    ['Author', article?.byline || metadata.author],
    ['Site', article?.siteName || metadata.site],
  ].filter(([, value]) => oneLine(value)).map(([name, value]) => `${name}: ${oneLine(value)}`).join('\n')
  const text = toMarkdown(main)
  // The article's own links come first, so a big menu cannot push them past the limit.
  const mainLinks = [...parseHTML(`<html><body>${main}</body></html>`).document.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')!)
  return { title: article?.title || metadata.title, text: facts ? `${facts}\n\n${text}` : text, links: [...mainLinks, ...everyLink] }
}

function readMetadata(document: ReturnType<typeof parseHTML>['document']) {
  const meta = (...names: string[]) => {
    for (const name of names) {
      const element = document.querySelector(`meta[property="${name}"], meta[name="${name}"], [itemprop="${name}"]`)
      const value = element?.getAttribute('content') || element?.getAttribute('datetime') || element?.textContent
      if (value?.trim()) return value
    }
    return ''
  }
  return {
    title: document.querySelector('title')?.textContent || meta('og:title') || document.querySelector('h1')?.textContent || '',
    published: meta('article:published_time', 'datePublished', 'date', 'pubdate', 'publish-date', 'dc.date', 'DC.date.issued', 'citation_publication_date'),
    author: meta('author', 'article:author', 'dc.creator', 'citation_author'),
    site: meta('og:site_name', 'application-name'),
  }
}

function toMarkdown(html: string): string {
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
  turndown.remove(['script', 'style', 'iframe', 'noscript', 'template'])
  // Pictures cannot be seen, and an image address in the text could make a viewer load it later.
  turndown.addRule('picture', { filter: 'img', replacement: (_content, node) => oneLine((node as Element).getAttribute('alt')) })
  turndown.addRule('emptyLink', { filter: (node) => node.nodeName === 'A' && !node.textContent?.trim() && !node.querySelector('img[alt]'), replacement: () => '' })
  turndown.addRule('cell', {
    filter: (node) => /^T[DH]$/.test(node.nodeName) && !node.querySelector('table, p, div, ul, ol'),
    replacement: (content) => `${content.replace(/\s+/g, ' ').trim()} | `,
  })
  turndown.addRule('row', { filter: 'tr', replacement: (content) => `\n${content.trim()}\n` })
  return turndown.turndown(html).trim()
}

function uniqueLinks(links: Iterable<string>, page: string): string[] {
  const unique = new Set<string>()
  for (const link of links) {
    if (unique.size >= MAX_LINKS) break
    const clean = cleanUrl(link)
    if (clean && clean !== page && clean.length <= MAX_URL) unique.add(clean)
  }
  return [...unique]
}

const oneLine = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
const visibleLength = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().length

// The worker's side of extractInWorker. Last, so that everything above exists when it runs.
if (!isMainThread && workerData?.readPageJob) parentPort!.postMessage(extract(workerData.readPageJob))
