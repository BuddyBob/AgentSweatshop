import assert from 'node:assert/strict'
import http from 'node:http'
import type { IncomingMessage, RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import tls from 'node:tls'
import zlib from 'node:zlib'
import { cleanUrl, isPublicAddress, ownNetworks, readPage, WebRefused } from '../server/web.ts'
import type { TestSeam } from '../server/web.ts'

const PUBLIC = '93.184.215.14'
const MB = 1024 * 1024
const requests: IncomingMessage[] = []
const routes = new Map<string, RequestListener>()
let port = 0

const server = http.createServer((request, response) => {
  requests.push(request)
  const route = routes.get(new URL(request.url!, 'http://x').pathname)
  if (route) route(request, response)
  else response.writeHead(404).end()
})
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
after(() => { server.closeAllConnections(); server.close() })

let next = 0
/** Serves a body at a fresh path and returns its address. */
function serve(body: string | Buffer, headers: http.OutgoingHttpHeaders = {}, status = 200): string {
  const path = `/p${next++}`
  routes.set(path, (_request, response) => response.writeHead(status, { 'content-type': 'text/html', ...headers }).end(body))
  return `http://news.example${path}`
}
const read = (url: string, seam: TestSeam = {}, more: { signal?: AbortSignal; allowed?: (url: string) => boolean } = {}) =>
  readPage(url, {
    allowed: () => true, ...more,
    request: { resolve: async () => [PUBLIC], reroute: { address: '127.0.0.1', port }, ...seam },
  })
const refused = (pattern: RegExp) => (error: unknown) => {
  assert.ok(error instanceof WebRefused, `expected WebRefused, got ${error}`)
  assert.match(error.message, pattern)
  return true
}
/** Fails if the promise is refused only after a request went out. */
async function refusedUnsent(work: () => Promise<unknown>, pattern: RegExp) {
  const sent = requests.length
  await assert.rejects(work, refused(pattern))
  assert.equal(requests.length, sent, 'a request was sent')
}

describe('addresses', () => {
  const table: [boolean, string[]][] = [
    [true, ['8.8.8.8', PUBLIC, '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']],
    [false, [
      '0.0.0.0', '0.1.2.3', '10.0.0.1', '127.0.0.1', '127.9.9.9', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1',
      '100.64.0.1', '100.127.255.255', '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
      '::', '::1', '::127.0.0.1', 'fe80::1', 'fe80::1%eth0', 'fec0::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '2001:db8::1', '100::1', '4000::1',
      '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::ffff:0:127.0.0.1',
      '64:ff9b::7f00:1', '64:ff9b::a00:1', '64:ff9b::a9fe:a9fe', '64:ff9b:1::808:808',
      '2002:7f00:1::1', '2002:c0a8:101::1', '2002:a9fe:a9fe::', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '', 'example.com', '8.8.8.8:80',
    ]],
  ]
  for (const [expected, addresses] of table) for (const address of addresses) {
    test(`${address || '(empty)'} is ${expected ? '' : 'not '}public`, () => assert.equal(isPublicAddress(address, []), expected))
  }

  test("this machine's own networks are refused even when globally routable", () => {
    const entry = (address: string, cidr: string, family: string) => ({ address, cidr, family, netmask: '', mac: '', internal: false })
    const own = ownNetworks({ eth0: [entry('2a00:1:2:3::5', '2a00:1:2:3::5/128', 'IPv6'), entry('81.2.3.4', '81.2.3.4/24', 'IPv4')] as never })
    assert.equal(isPublicAddress('2a00:1:2:3::99', own), false)
    assert.equal(isPublicAddress('2a00:1:2:7::99', own), false, 'a sibling subnet of the same home')
    assert.equal(isPublicAddress('81.2.3.200', own), false)
    assert.equal(isPublicAddress('::ffff:81.2.3.200', own), false)
    assert.equal(isPublicAddress('2a00:9:2:3::5', own), true)
    assert.equal(isPublicAddress('81.2.4.4', own), true)
  })
})

describe('what may be opened', () => {
  const badHosts = ['127.0.0.1', '2130706433', '0x7f.1', '0177.0.0.1', '127.1', '0', '192.168.0.1', '169.254.169.254', '１２７.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '[64:ff9b::7f00:1]', '[fe80::1]']
  for (const host of badHosts) test(`IP address ${host} is refused`, () => refusedUnsent(() => read(`http://${host}/`), /private network/))

  test('names with a private answer are refused, alone or mixed with public ones', async () => {
    for (const answer of [['10.0.0.1'], [PUBLIC, '10.0.0.1'], ['::1', PUBLIC], [PUBLIC, '2606:4700::1', '169.254.169.254']]) {
      await refusedUnsent(() => read(serve('x'), { resolve: async () => answer }), /private network/)
    }
  })
  test('names that do not resolve are refused', async () => {
    await refusedUnsent(() => read(serve('x'), { resolve: async () => [] }), /no website called news\.example/)
    await refusedUnsent(() => read(serve('x'), { resolve: async () => { throw new Error('ENOTFOUND') } }), /no website/)
  })
  test('the default resolver is checked too', () =>
    assert.rejects(readPage('http://localhost/', { allowed: () => true }), refused(/private network/)))

  test('schemes, ports and credentials', async () => {
    await refusedUnsent(() => read('file:///etc/passwd'), /Only http/)
    await refusedUnsent(() => read('ftp://news.example/'), /Only http/)
    await refusedUnsent(() => read('http://news.example:8080/'), /port 8080/)
    await refusedUnsent(() => read('http://me:secret@news.example/'), /password/)
    await refusedUnsent(() => read('news.example'), /complete web address/)
  })
  test('an address that was not found first is refused', async () => {
    const asked: string[] = []
    await refusedUnsent(() => read('http://News.example/a?leak=1#x', {}, { allowed: (url) => { asked.push(url); return false } }), /search/)
    assert.equal(asked[0], 'http://news.example/a?leak=1')
  })
  test('cleanUrl', () => {
    assert.equal(cleanUrl('HTTPS://Example.com:443#top'), 'https://example.com/')
    assert.equal(cleanUrl('javascript:alert(1)'), undefined)
  })
})

describe('connecting', () => {
  test('a name is resolved once, and the socket uses the address that was checked', async () => {
    // No reroute: the address must be the one checked. It is one nothing can answer at, so watch the socket.
    let calls = 0
    const dialled: unknown[] = []
    const { default: net } = await import('node:net')
    const original = net.Socket.prototype.connect
    net.Socket.prototype.connect = function (this: import('node:net').Socket, ...args: unknown[]) {
      const options = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host: string; lookup: (...a: unknown[]) => void }
      options.lookup(options.host, { all: true }, (_error: unknown, found: unknown) => dialled.push(found))
      process.nextTick(() => this.destroy(Object.assign(new Error('blocked by test'), { code: 'ETEST' })))
      return this
    } as never
    try {
      await assert.rejects(
        readPage('http://rebind.example/', { allowed: () => true, request: { resolve: async () => (calls++ ? ['127.0.0.1'] : [PUBLIC]) } }),
        refused(/ETEST/),
      )
    } finally {
      net.Socket.prototype.connect = original
    }
    assert.equal(calls, 1)
    assert.deepEqual(dialled, [[{ address: PUBLIC, family: 4 }]])
  })
  test('a redirect back to a name that has been rebound is checked again', async () => {
    let calls = 0
    const url = serve('', { location: '/again' }, 302)
    const sent = requests.length
    await assert.rejects(read(url, { resolve: async () => (calls++ ? ['127.0.0.1'] : [PUBLIC]) }), refused(/private network/))
    assert.equal(requests.length, sent + 1)
  })
  test('sends a plain GET that says nothing about the user', async () => {
    const page = await read(`${serve('<p>hello</p>')}?q=1#part`)
    const request = requests.at(-1)!
    assert.equal(request.method, 'GET')
    assert.match(request.url!, /^\/p\d+\?q=1$/)
    assert.deepEqual(request.headers, {
      host: 'news.example', connection: 'close', 'accept-encoding': 'gzip, br',
      'user-agent': 'Mozilla/5.0 (compatible; PageReader/1.0)', accept: request.headers.accept,
    })
    assert.doesNotMatch(page.url, /#/)
  })
  test('cookies are not carried across a redirect', async () => {
    await read(serve('', { location: serve('ok'), 'set-cookie': 'a=b' }, 302))
    assert.equal(requests.at(-1)!.headers.cookie, undefined)
    assert.equal(requests.at(-1)!.headers.referer, undefined)
  })
  test('https sends the host name for SNI and rejects an unverifiable server', async () => {
    const names: string[] = []
    const secure = tls.createServer({ SNICallback: (name, done) => { names.push(name); done(new Error('no certificate')) } })
    secure.on('tlsClientError', () => {})
    await new Promise<void>((resolve) => secure.listen(0, '127.0.0.1', resolve))
    const reroute = { address: '127.0.0.1', port: (secure.address() as AddressInfo).port }
    await assert.rejects(read('https://news.example/', { reroute }), refused(/Could not read news\.example/))
    secure.close()
    assert.deepEqual(names, ['news.example'])
  })
})

describe('redirects', () => {
  test('to private or forbidden places are refused', async () => {
    const cases: [string, RegExp][] = [
      ['http://127.0.0.1/', /private/], ['http://[::1]/', /private/], ['//169.254.169.254/latest', /private/],
      ['http://news.example:22/', /port 22/], ['file:///etc/passwd', /Only http/], ['http://a:b@news.example/', /password/],
    ]
    for (const [location, pattern] of cases) await assert.rejects(read(serve('', { location }, 302)), refused(pattern))
    await assert.rejects(
      read(serve('', { location: 'http://inside.example/' }, 301), { resolve: async (host) => [host === 'inside.example' ? '10.0.0.8' : PUBLIC] }),
      refused(/inside\.example is on a private/),
    )
  })
  test('five are followed without asking allowed again, six are not', async () => {
    let url = serve('<p>the end</p>')
    const last = url
    for (let i = 0; i < 5; i++) url = serve('', { location: url }, 302)
    const start = url
    const page = await read(start, {}, { allowed: (asked) => asked === start })
    assert.equal(page.url, last)
    await assert.rejects(read(serve('', { location: start }, 302)), refused(/more than 5 times/))
  })
})

describe('responses', () => {
  test('bad statuses are named', async () => {
    await assert.rejects(read(serve('', {}, 404)), refused(/404 Not Found/))
    await assert.rejects(read(serve('', {}, 503)), refused(/503/))
    await assert.rejects(read(serve('', {}, 302)), refused(/302/))
  })
  test('other content types are refused by name', async () => {
    for (const type of ['application/pdf', 'image/png', 'image/svg+xml', 'application/octet-stream', 'text/css']) {
      await assert.rejects(read(serve('x', { 'content-type': type })), refused(new RegExp(type.replace('+', '\\+'))))
    }
    await assert.rejects(read(serve('x', { 'content-type': '' })), refused(/not stated/))
  })
  test('an endless body is cut off while streaming', async () => {
    let written = 0
    let closed: Promise<void>
    routes.set('/endless', (_request, response) => {
      closed = new Promise((resolve) => response.on('close', resolve))
      response.writeHead(200, { 'content-type': 'text/plain' })
      const more = () => {
        while (!response.destroyed) { written += 65536; if (!response.write(Buffer.alloc(65536, 97))) break }
      }
      response.on('drain', more)
      more()
    })
    await assert.rejects(read('http://news.example/endless'), refused(/too big/))
    await closed!
    assert.ok(written < 50 * MB)
  })
  test('compression bombs are stopped, ordinary compression is read', async () => {
    const zeros = Buffer.alloc(200 * MB)
    const before = process.memoryUsage().arrayBuffers
    for (const [encoding, compress] of [['gzip', zlib.gzipSync], ['deflate', zlib.deflateSync], ['br', (data: Buffer | string) => zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } })]] as const) {
      const url = serve(compress(zeros), { 'content-encoding': encoding, 'content-type': 'text/plain' })
      await assert.rejects(read(url), refused(/too big/))
      assert.ok(process.memoryUsage().arrayBuffers - before < 60 * MB, 'the bomb was unpacked')
      const page = await read(serve(compress('fine'), { 'content-encoding': encoding, 'content-type': 'text/plain' }))
      assert.equal(page.text, 'fine')
    }
    await assert.rejects(read(serve('x', { 'content-encoding': 'zstd' })), refused(/zstd/))
    await assert.rejects(read(serve('not gzip', { 'content-encoding': 'gzip' })), refused(/Could not read/))
  })
  test('time limit and stop signal, in every phase', async () => {
    routes.set('/silent', () => {})
    routes.set('/stall', (_request, response) => { response.writeHead(200, { 'content-type': 'text/plain' }).write('a') })
    const never: TestSeam = { resolve: () => new Promise(() => {}) }
    for (const [path, seam] of [['silent', {}], ['stall', {}], ['dns', never]] as const) {
      await assert.rejects(read(`http://news.example/${path}`, { ...seam, timeoutMs: 80 }), refused(/took longer/))
      const stop = new AbortController()
      setTimeout(() => stop.abort(new Error('boss said stop')), 40)
      await assert.rejects(read(`http://news.example/${path}`, seam, { signal: stop.signal }), /boss said stop/)
    }
    await assert.rejects(read(serve('x'), {}, { signal: AbortSignal.abort(new Error('already')) }), /already/)
  })
  test('a page built to choke the parser does not block or outlive the time limit', async () => {
    const url = serve('<div><a href="/x">'.repeat(150_000))
    let ticks = 0
    const ticker = setInterval(() => ticks++, 20)
    const started = performance.now()
    await assert.rejects(read(url, { timeoutMs: 1000 }), WebRefused)
    clearInterval(ticker)
    const took = performance.now() - started
    assert.ok(took < 2000, `took ${took} ms`)
    assert.ok(ticks > took / 60, `event loop was blocked: ${ticks} ticks in ${took} ms`)
  })
})

describe('charset', () => {
  const latin = (text: string) => Buffer.from(text, 'latin1')
  const cases: [string, string | Buffer, string][] = [
    ['header', latin('<p>café</p>'), 'text/html; charset=ISO-8859-1'],
    ['meta charset', latin('<meta charset="windows-1252"><p>café</p>'), 'text/html'],
    ['meta http-equiv', latin('<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"><p>café</p>'), 'text/html'],
    ['xml declaration', latin('<?xml version="1.0" encoding="ISO-8859-1"?><a>café</a>'), 'text/xml'],
    ['utf-8 by default', '<p>café</p>', 'text/html'],
    ['unknown label', '<p>café</p>', 'text/html; charset=nonsense'],
    ['byte order mark', Buffer.from('\ufeffcafé', 'utf16le'), 'text/plain'],
  ]
  for (const [name, body, type] of cases) test(name, async () => assert.match((await read(serve(body, { 'content-type': type }))).text, /café/))
})

describe('extraction', () => {
  const paragraph = 'The council voted on Tuesday to close the mill, after a long debate that drew residents from every ward of the town. '.repeat(4)
  const article = `<!doctype html><html><head><title>Mill to close</title><base href="/news/">
    <meta property="article:published_time" content="2026-03-04T10:00:00Z"><meta name="author" content="Ada Reporter">
    <meta property="og:site_name" content="Town Paper"><style>.x{color:red}</style></head>
    <body><nav><a href="/menu">Menu item</a></nav>
    <article><h1>Mill to close</h1><p>${paragraph}<a href="report.html#p2" title="t">the report</a></p><script>evil()</script>
    <h2>Costs</h2><p>${paragraph}<a href="javascript:evil()">bad link</a></p><iframe src="http://frame.example/"></iframe>
    <img src="http://track.example/x.png" alt="The mill"><table><tr><th>Year</th><th>Jobs</th></tr><tr><td>2025</td><td>40</td></tr></table>
    <p>${paragraph}</p></article>
    <footer><a href="https://other.example/">Other</a><a href="report.html">again</a><a href="mailto:a@b.c">mail</a></footer></body></html>`

  test('an article becomes markdown with its facts first', async () => {
    const page = await read(serve(article))
    assert.equal(page.title, 'Mill to close')
    assert.ok(page.text.startsWith('Published: 2026-03-04T10:00:00Z\nAuthor: Ada Reporter\nSite: Town Paper\n\n'), page.text.slice(0, 200))
    assert.match(page.text, /\[the report\]\(http:\/\/news\.example\/news\/report\.html#p2\)/)
    assert.match(page.text, /^## Costs$/m)
    assert.match(page.text, /2025 \| 40/)
    assert.doesNotMatch(page.text, /evil|frame\.example|track\.example|color:red|Menu item/)
    assert.deepEqual(page.links, ['http://news.example/news/report.html', 'http://news.example/menu', 'https://other.example/'])
    assert.equal(page.truncated, false)
  })
  test('nothing in the page is loaded', async () => {
    const sent = requests.length
    await read(serve('<html><head><link rel="stylesheet" href="/s.css"><script src="/s.js"></script></head><body><img src="/i.png"><iframe src="/f"></iframe><p>hi</p></body></html>'))
    assert.equal(requests.length, sent + 1)
  })
  test('pages that are not articles, or leave out tags, fall back to the body', async () => {
    assert.match((await read(serve('<title>Short</title><p>Just <b>this</b>.'))).text, /Just \*\*this\*\*\./)
    assert.match((await read(serve('<html><head><title>T</title></head><p>No body tag</html>'))).text, /No body tag/)
    assert.equal((await read(serve(''))).text, '')
  })
  test('a front page keeps its list, not just its longest box', async () => {
    const items = Array.from({ length: 40 }, (_, i) => `<li><a href="/s${i}">Headline number ${i} about the town</a><a href="/icon"></a></li>`).join('')
    const page = await read(serve(`<html><body><nav>Menu</nav><ul>${items}</ul><div><p>${'We use cookies, and here is why, at length. '.repeat(8)}</p></div><footer>Legal</footer></body></html>`))
    assert.match(page.text, /\[Headline number 0 about the town\]\(http:\/\/news\.example\/s0\)/)
    assert.match(page.text, /Headline number 39/)
    assert.doesNotMatch(page.text, /Menu|Legal|\[\]/)
  })
  test('long text and many links are capped', async () => {
    const links = Array.from({ length: 400 }, (_, i) => `<a href="/l${i}#a">l</a><a href="/l${i}#b">l</a>`).join(' ')
    const page = await read(serve(`<html><body><p>${'word '.repeat(12_000)}</p>${links}</body></html>`))
    assert.equal(page.text.length, 40_000)
    assert.equal(page.truncated, true)
    assert.equal(page.links.length, 300)
    assert.equal(new Set(page.links).size, 300)
  })
  test('feeds and JSON keep their text and give up their links', async () => {
    const feed = await read(serve('<rss><channel><title>Feed</title><item><link>https://a.example/1?x=1&amp;y=2</link></item></channel></rss>', { 'content-type': 'application/rss+xml' }))
    assert.equal(feed.title, 'Feed')
    assert.deepEqual(feed.links, ['https://a.example/1?x=1&y=2'])
    const json = await read(serve('{"u":"https:\\/\\/b.example\\/2"}', { 'content-type': 'application/json' }))
    assert.deepEqual(json.links, ['https://b.example/2'])
  })
})
