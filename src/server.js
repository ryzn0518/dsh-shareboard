import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Problem, check, ownerId, maxBytes, sessionLifetime } from './settings.js'

const assets = new Map([
  ['/', ['text/html', readFileSync(new URL('../web/index.html', import.meta.url))]],
  ['/app.js', ['text/javascript', readFileSync(new URL('../web/app.js', import.meta.url))]],
  ['/style.css', ['text/css', readFileSync(new URL('../web/style.css', import.meta.url))]],
])
const example = readFileSync(new URL('../examples/studio.html', import.meta.url), 'utf8')
const basePolicy =
  "default-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'"
const shellPolicy = `${basePolicy}; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'`
const framePolicy = `${basePolicy}; sandbox allow-scripts; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'`

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', shellPolicy)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()',
  )
  res.setHeader('X-Robots-Tag', 'noindex, nofollow')
}

async function payload(req) {
  const type = req.headers['content-type']?.split(';')[0].trim()
  check(type === 'application/json', 'Send application/json.', 415)
  let bytes = 0
  const parts = []
  for await (const part of req) {
    bytes += part.length
    check(bytes <= 2 * maxBytes + 4096, 'Request is too large.', 413)
    parts.push(part)
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* report malformed input consistently */
  }
  throw new Problem(400, 'Invalid JSON body.')
}

function respond(res, status, type, data) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` })
  res.end(data)
}

export function buildServer(store, { origin }) {
  const url = new URL(origin)
  const secure = url.protocol === 'https:'
  const cookie = secure ? '__Host-sb' : `sb_${url.port}`
  const setCookie = (value) =>
    cookie +
    '=' +
    value +
    '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
    (value ? sessionLifetime / 1000 : 0) +
    (secure ? '; Secure' : '')

  async function handle(req, res) {
    securityHeaders(res)
    check(
      req.headers.host === url.host && req.url.startsWith('/') && !req.url.startsWith('//'),
      'Unexpected host.',
      403,
    )
    const path = req.url.split('?')[0]
    const json = (data) => respond(res, 200, 'application/json', JSON.stringify(data))
    const read = req.method === 'GET'
    check(read || req.method === 'POST', 'Method unavailable.', 405)
    if (read) {
      if (path === '/healthz') return json({ ok: true })
      const asset = assets.get(/^\/(?:p|manage)\/[0-9a-f-]{36}$/.test(path) ? '/' : path)
      if (asset) return respond(res, 200, ...asset)
    }
    if (!read) check(req.headers.origin === origin, 'Open this action from Shareboard.', 403)
    const sid = req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(`${cookie}=`))
      ?.slice(cookie.length + 1)
    if (!read && path === '/api/join') {
      const { code } = await payload(req)
      const session = store.redeem(code)
      res.setHeader('Set-Cookie', setCookie(session))
      return json({ ok: true })
    }
    if (!read && path === '/api/logout') {
      store.logout(sid)
      res.setHeader('Set-Cookie', setCookie(''))
      return json({ ok: true })
    }
    const person = store.identity(sid)
    if (read && path === '/api/me') return json({ person, owner: person?.id === ownerId })
    check(person, 'Sign in with an invitation.', 401)

    // Recheck after reading the body. A membership may have been revoked during upload.
    const data = read ? null : await payload(req)
    if (!read) check(store.identity(sid)?.id === person.id, 'Please sign in again.', 401)
    const view = path.match(/^\/api\/view\/([0-9a-f-]{36})$/)
    if (read && view) return json(store.view(view[1], person.id))
    if (!read && path === '/api/request') return json(store.request(data.id, person.id))
    const frame = path.match(/^\/embed\/(live|preview)\/([0-9a-f-]{36})\/(\d+)$/)
    if (read && frame) {
      check(
        req.headers['sec-fetch-dest'] === 'iframe' && req.headers['sec-fetch-site'] === 'same-origin',
        'Open this page in Shareboard.',
        403,
      )
      const html = store.render(frame[2], person.id, Number(frame[3]), frame[1] === 'preview')
      res.setHeader('Content-Security-Policy', framePolicy)
      res.setHeader('X-Frame-Options', 'SAMEORIGIN')
      return respond(res, 200, 'text/html', html)
    }

    check(person.id === ownerId, 'Publisher access required.', 403)
    if (read && path === '/api/pages') return json(store.list())
    const details = path.match(/^\/api\/page\/([0-9a-f-]{36})$/)
    if (read && details) return json(store.details(details[1]))
    const edit = path.match(/^\/api\/source\/([0-9a-f-]{36})\/(\d+)$/)
    if (read && edit) return json(store.version(edit[1], Number(edit[2])))
    if (!read && path === '/api/draft') {
      if (data.example === true) return json(store.draft({ title: 'Studio report', html: example }))
      return json(store.draft(data))
    }
    if (!read && path === '/api/control') return json(store.change(data))
    throw new Problem(404, 'Unknown route.')
  }

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) return
      const known = error instanceof Problem
      if (!known) console.error('Shareboard request failed:', error.code || error.name)
      respond(
        res,
        known ? error.status : 500,
        'application/json',
        JSON.stringify({ error: known ? error.message : 'Cannot complete this request.' }),
      )
    })
  })
  return server
}
