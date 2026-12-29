import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, openStore } from '../src/store.js'
import { configuration, ownerId, maxBytes } from '../src/settings.js'
import { executeTool, specs } from '../src/tools.js'

const status = (n) => (e) => e.status === n
const first = { title: 'Quarterly review', html: '<p>Old report</p>' }

function sample(t) {
  const db = new Store()
  t.after(() => db.close())
  const { id } = db.draft(first)
  const action = (name, input = {}) =>
    db.change({ id, revision: db.page(id).revision, action: name, ...input })
  const register = (nickname) => {
    const session = db.redeem(action('invite', { nickname }).ticket)
    return { person: db.identity(session).id, session }
  }
  return { db, id, action, register }
}

test('new pages are private and unpublished, even for team members', (t) => {
  const { db, id, register } = sample(t)
  const { person } = register('Riley')
  assert.equal(db.page(id).live, null)
  assert.equal(db.page(id).sharing, 'restricted')
  assert.throws(() => db.view(id, person), status(404))
  assert.throws(() => db.render(id, person, 1, true), status(404))
  assert.throws(() => db.render(id, person, 1, false), status(404))
  assert.equal(db.render(id, ownerId, 1, true), first.html)
})

test('editing, renaming and restoring never modify the live snapshot', (t) => {
  const { db, id, register, action } = sample(t)
  const { person } = register('Chao')
  action('publish', { version: 1 })
  const current = db.page(id)
  db.draft({ id, base: 1, title: 'New name', find: 'Old', replace: 'Updated' })
  assert.equal(db.view(id, person).title, first.title)
  assert.equal(db.render(id, person, 1, false), first.html)
  assert.throws(() => db.render(id, person, 2, false), status(404))
  assert.throws(
    () => db.change({ id, revision: current.revision, action: 'publish', version: 1 }),
    status(409),
  )
  assert.throws(() => action('publish', { version: 1 }), status(409))
  action('publish', { version: 2 })
  assert.throws(() => db.render(id, person, 1, false), status(404))
  assert.equal(db.render(id, person, 2, false), '<p>Updated report</p>')
  assert.equal(db.view(id, person).title, 'New name')
  db.draft({ id, base: 2, restore: 1 })
  assert.equal(db.view(id, person).version, 2)
  assert.equal(db.version(id, 3).title, first.title)
  assert.equal(db.version(id, 3).html, first.html)
  action('unpublish')
  assert.throws(() => db.view(id, person), status(404))
  action('publish', { version: 3 })
  assert.equal(db.render(id, person, 3, false), first.html)
})

test('concurrent updates, ambiguous edits and invalid data fail atomically', (t) => {
  const { db, id } = sample(t)
  for (const attempt of [
    { id, base: 0, html: 'A' },
    { id, base: 1, find: 'p', replace: 'b' },
    { id, base: 1, find: 'missing', replace: '' },
    { id, base: 1, html: '', title: 'Empty' },
    { id, base: 1, restore: 99 },
    { id, base: 1, html: 'data', restore: 1 },
    { id, base: 1, title: 'title\nsecond', html: 'data' },
    { id, base: 1, html: '新'.repeat(Math.ceil(maxBytes / 3)) },
  ])
    assert.throws(() => db.draft(attempt))
  assert.equal(db.page(id).head, 1)
  assert.equal(db.page(id).revision, 1)
  assert.equal(db.details(id).versions.length, 1)
  assert.throws(() => db.draft({ title: 'ok', html: ' ' }))
  assert.equal(db.list().length, 1)
})

test('team scope respects explicit blocks and private grants survive narrowing', (t) => {
  const { db, id, register, action } = sample(t)
  const a = register('Viewer')
  const b = register('Visitor')
  const c = register('Blocked')
  action('rule', { person: b.person, rule: 'inherit' })
  action('rule', { person: c.person, rule: 'block' })
  action('publish', { version: 1 })
  assert.deepEqual(db.view(id, b.person), { status: 'restricted' })
  db.request(id, b.person)
  action('scope', { sharing: 'team' })
  assert.equal(db.view(id, a.person).status, 'open')
  assert.equal(db.view(id, b.person).status, 'open')
  assert.equal(db.view(id, c.person).status, 'restricted')
  assert.equal(db.list()[0].pending, 0)
  assert.throws(() => db.render(id, c.person, 1, false), status(404))
  assert.equal(db.canRead(db.page(id), 'unknown'), false)
  action('scope', { sharing: 'restricted' })
  assert.equal(db.view(id, b.person).status, 'restricted')
  assert.equal(db.view(id, a.person).status, 'open')
  assert.throws(() => action('rule', { person: ownerId, rule: 'block' }))
})

test('requests are idempotent and an old decision cannot apply to a new request', (t) => {
  const { db, id, register, action } = sample(t)
  const { person } = register('Kim')
  action('publish', { version: 1 })
  action('rule', { person, rule: 'inherit' })
  const before = db.page(id).revision
  assert.equal(db.request(id, person).status, 'pending')
  db.request(id, person)
  assert.equal(db.page(id).revision, before + 1)
  assert.equal(db.list()[0].pending, 1)
  const request = db.details(id).members[0].request
  action('review', { person, request, approve: false })
  assert.deepEqual(db.view(id, person), { status: 'declined' })
  assert.equal(db.list()[0].pending, 0)
  db.request(id, person)
  assert.throws(() => action('review', { person, request, approve: true }), status(409))
  action('review', { person, request: db.details(id).members[0].request, approve: true })
  assert.equal(db.view(id, person).status, 'open')
  assert.equal(db.list()[0].pending, 0)
})

test('single-use invites, expiry, logout and removing a person invalidate credentials', (t) => {
  const { db, register, action } = sample(t)
  const { person, session } = register('Sam')
  const first = action('reissue', { person }).ticket
  const next = action('reissue', { person }).ticket
  assert.throws(() => db.redeem(first), status(401))
  const another = db.redeem(next)
  assert.throws(() => db.redeem(next), status(401))
  db.logout(another)
  assert.equal(db.identity(another), null)
  const ticket = action('reissue', { person }).ticket
  action('remove', { person })
  assert.equal(db.identity(session), null)
  assert.throws(() => db.redeem(ticket), status(401))
  const expired = db.issue()
  db.run('UPDATE tickets SET expires=0')
  assert.throws(() => db.redeem(expired), status(401))
  const s = db.redeem(db.issue())
  db.run('UPDATE sessions SET expires=0')
  assert.equal(db.identity(s), null)
})

test('membership and publication changes invalidate stale approvals across pages', (t) => {
  const { db, id, action } = sample(t)
  action('scope', { sharing: 'team' })
  const v = db.page(id).revision
  const other = db.draft(first)
  db.change({ id: other.id, revision: 1, action: 'invite', nickname: 'Other' })
  assert.throws(() => db.change({ id, revision: v, action: 'publish', version: 1 }), status(409))
  assert.equal(db.page(id).live, null)
  assert.throws(() => action('invite', { nickname: 'other' }), status(409))
  assert.equal(db.details(id).members.length, 1)
})

test('the plugin and server can close, reopen, and update the same draft across processes', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'shareboard-store-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const invoke = (key, args) =>
    executeTool(
      specs.find((s) => s.name === `shareboard_${key}`),
      args,
      { home, origin: 'http://127.0.0.1:4178' },
    )
  assert.deepEqual(
    specs.map((s) => s.name),
    ['shareboard_create', 'shareboard_list', 'shareboard_read', 'shareboard_edit'],
  )
  const { id, preview } = invoke('create', first)
  assert.equal(preview, `http://127.0.0.1:4178/manage/${id}`)
  let db = openStore(home)
  const { ticket } = db.change({ id, action: 'invite', revision: 1, nickname: 'Teammate' })
  const session = db.redeem(ticket)
  db.change({ id, action: 'publish', revision: 2, version: 1 })
  const updated = invoke('edit', { id, base: 1, html: 'a'.repeat(16100) })
  assert.equal(updated.published, 1)
  assert.equal(updated.version, 2)
  db.close()
  db = openStore(home)
  assert.equal(db.render(id, db.identity(session).id, 1, false), first.html)
  db.close()
  assert.equal(invoke('list', { search: 'QuArTeR' })[0].id, id)
  const offset = invoke('read', { id }).nextOffset
  assert.equal(offset, 16000)
  assert.equal(invoke('read', { id, offset }).untrustedHtml.length, 100)
  assert.equal(invoke('read', { id, offset }).nextOffset, null)
  assert.throws(() => invoke('edit', { id, base: 1, html: 'stale' }), status(409))
})

test('only local loopback or a canonical HTTPS origin can be advertised', () => {
  assert.equal(configuration({}).origin, 'http://127.0.0.1:4178')
  assert.equal(configuration({ SHAREBOARD_ORIGIN: 'https://example.org' }).origin, 'https://example.org')
  for (const bad of [
    'http://example.org',
    'https://example.org/a',
    'https://example.org/#frag',
    'https://name@example.org',
  ]) {
    assert.throws(() => configuration({ SHAREBOARD_ORIGIN: bad }))
  }
  assert.throws(() => configuration({ SHAREBOARD_HOME: 'relative' }))
  assert.throws(() => configuration({ SHAREBOARD_PORT: '70000' }))
})
