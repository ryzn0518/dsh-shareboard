import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { Store } from '../src/store.js'
import { buildServer } from '../src/server.js'

async function fixture(t) {
  const db = new Store()
  const origin = 'https://pages.example.org'
  const server = buildServer(db, { origin })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    db.close()
  })
  function send(path, { cookie = '', body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const request = http.request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          path,
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            host: 'pages.example.org',
            origin,
            cookie,
            'content-type': 'application/json',
            ...headers,
          },
        },
        (response) => {
          let value = ''
          response.setEncoding('utf8')
          response.on('data', (chunk) => {
            value += chunk
          })
          response.on('end', () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              body: value,
              json: () => JSON.parse(value),
            }),
          )
        },
      )
      request.on('error', reject)
      request.end(body === undefined ? undefined : JSON.stringify(body))
    })
  }
  async function login(code) {
    const result = await send('/api/join', { body: { code } })
    assert.equal(result.status, 200)
    const cookie = result.headers['set-cookie'][0]
    assert.match(cookie, /^__Host-sb=.*HttpOnly.*SameSite=Lax.*Secure/)
    assert.equal(result.body.includes(code), false)
    return cookie.split(';')[0]
  }
  const owner = await login(db.issue())
  const { id } = db.draft({ title: 'Private title', html: '<h1>Reader content</h1>' })
  const invite = db.change({ action: 'invite', id, revision: 1, nickname: 'Pat' })
  const member = await login(invite.ticket)
  db.change({ action: 'publish', id, revision: 2, version: 1 })
  return { send, db, owner, member, id }
}
const headers = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' }

test('reader can only fetch the live frame and cannot read draft source, metadata or member lists', async (t) => {
  const { send, db, owner, member, id } = await fixture(t)
  db.draft({ id, base: 1, title: 'Secret draft', html: '<p>Draft only</p>' })
  const live = await send(`/api/view/${id}`, { cookie: member })
  assert.deepEqual(live.json(), { status: 'open', version: 1, title: 'Private title' })
  for (const path of ['/api/pages', `/api/page/${id}`, `/api/source/${id}/2`]) {
    assert.equal((await send(path, { cookie: member })).status, 403)
    assert.equal((await send(path)).status, 401)
  }
  const frame = `/embed/live/${id}/1`
  assert.equal((await send(frame, { headers })).status, 401)
  assert.equal((await send(frame, { cookie: member })).status, 403)
  assert.equal((await send(`/embed/live/${id}/2`, { cookie: member, headers })).status, 404)
  assert.equal((await send(`/embed/preview/${id}/2`, { cookie: member, headers })).status, 404)
  assert.equal((await send(`/embed/preview/${id}/2`, { cookie: owner, headers })).body, '<p>Draft only</p>')
  const result = await send(frame, { cookie: member, headers })
  assert.equal(result.body, '<h1>Reader content</h1>')
  assert.equal(result.headers['cache-control'], 'no-store')
  const csp = result.headers['content-security-policy']
  for (const item of [
    "default-src 'none'",
    'sandbox allow-scripts',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ]) {
    assert.ok(csp.includes(item))
  }
  assert.ok(!csp.includes('allow-same-origin'))
})

test('all writes require matching origin, authority and JSON, management is publisher-only', async (t) => {
  const { send, owner, member, id } = await fixture(t)
  const body = { id, revision: 3, action: 'unpublish' }
  for (const h of [
    { origin: 'https://other.example.org' },
    { origin: 'null' },
    { host: 'unknown.example.org' },
  ]) {
    assert.equal((await send('/api/control', { cookie: owner, body, headers: h })).status, 403)
  }
  assert.equal(
    (await send('/api/control', { cookie: owner, body, headers: { 'content-type': 'text/plain' } })).status,
    415,
  )
  assert.equal((await send('/api/control', { cookie: member, body })).status, 403)
  assert.equal((await send('/api/draft', { cookie: member, body: { title: 'no', html: 'x' } })).status, 403)
  assert.equal((await send('/api/control', { cookie: owner, body })).status, 200)
  assert.equal((await send('/api/control', { cookie: owner, body })).status, 409)
  assert.equal((await send(`/api/view/${id}`, { cookie: member })).status, 404)
})

test('revocation is enforced by the content endpoint, including after reader sign-out', async (t) => {
  const { send, db, member, owner, id } = await fixture(t)
  const person = db.details(id).members[0].id
  const frame = `/embed/live/${id}/1`
  const view = `/api/view/${id}`
  const change = async (fields) =>
    send('/api/control', { cookie: owner, body: { id, revision: db.page(id).revision, person, ...fields } })
  assert.equal((await change({ action: 'rule', rule: 'inherit' })).status, 200)
  assert.equal((await send(frame, { cookie: member, headers })).status, 404)
  assert.deepEqual((await send(view, { cookie: member })).json(), { status: 'restricted' })
  assert.deepEqual((await send('/api/request', { cookie: member, body: { id } })).json(), {
    status: 'pending',
  })
  const request = db.details(id).members[0].request
  assert.equal((await change({ action: 'review', request, approve: true })).status, 200)
  assert.equal((await send(frame, { cookie: member, headers })).status, 200)
  assert.equal((await send('/api/logout', { cookie: member, body: {} })).status, 200)
  assert.equal((await send(frame, { cookie: member, headers })).status, 401)
})

test('public shell is data-free, uses no third-party assets and rejects unsolicited framing', async (t) => {
  const { send, id } = await fixture(t)
  const view = await send(`/p/${id}`)
  assert.ok(!view.body.includes('Reader content') && !view.body.includes('Private title'))
  assert.match(view.headers['content-security-policy'], /frame-ancestors 'none'/)
  assert.equal(view.headers['referrer-policy'], 'no-referrer')
  assert.ok(!view.body.includes('https://'))
  assert.equal((await send('/api/me')).json().owner, false)
  assert.equal((await send('/api/join', { body: { code: 'unknown' } })).status, 401)
})
