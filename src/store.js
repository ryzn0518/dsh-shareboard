import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { check, label, content, ownerId, sessionLifetime, ticketLifetime } from './settings.js'

const token = () => randomBytes(32).toString('base64url')
const digest = (value) => createHash('sha256').update(value).digest('hex')
const validKey = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
const idPattern = /^[0-9a-f-]{36}$/
const mismatch = 'The page has changed. Reload and review the latest version.'
const missing = 'Page unavailable.'

export function openStore(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const dir = lstatSync(home)
  check(
    dir.isDirectory() && (process.platform === 'win32' || (dir.mode & 0o077) === 0),
    'Use a dedicated private directory for SHAREBOARD_HOME (mode 0700).',
  )
  return new Store(join(home, 'pages.sqlite'))
}

export class Store {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS people(
        id TEXT PRIMARY KEY, nickname TEXT NOT NULL UNIQUE COLLATE NOCASE, created INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS tickets(
        key TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions(
        key TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS pages(
        id TEXT PRIMARY KEY, head INTEGER NOT NULL, live INTEGER, revision INTEGER NOT NULL,
        sharing TEXT NOT NULL CHECK(sharing IN ('restricted','team')), updated INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS versions(
        page TEXT NOT NULL REFERENCES pages(id), number INTEGER NOT NULL,
        title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY(page,number)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS access(
        page TEXT NOT NULL REFERENCES pages(id), person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        rule TEXT NOT NULL CHECK(rule IN ('view','block')), PRIMARY KEY(page,person)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS requests(
        id TEXT PRIMARY KEY, page TEXT NOT NULL REFERENCES pages(id),
        person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        created INTEGER NOT NULL, declined INTEGER NOT NULL DEFAULT 0, UNIQUE(page,person)
      ) STRICT;
      INSERT OR IGNORE INTO people(id,nickname,created) VALUES ('publisher','Publisher',0);
    `)
  }

  close() {
    this.db.close()
  }
  get(sql, ...values) {
    return this.db.prepare(sql).get(...values)
  }
  all(sql, ...values) {
    return this.db.prepare(sql).all(...values)
  }
  run(sql, ...values) {
    return this.db.prepare(sql).run(...values)
  }

  atomic(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Session and invitation handles are unrelated. Only their digests reach disk.
  issue(person = ownerId) {
    return this.atomic(() => this.newTicket(person))
  }

  newTicket(person) {
    const key = token()
    this.run('DELETE FROM tickets WHERE expires <= ? OR person = ?', Date.now(), person)
    this.run('INSERT INTO tickets VALUES(?,?,?)', digest(key), person, Date.now() + ticketLifetime)
    return key
  }

  redeem(key) {
    check(validKey(key), 'Invalid or expired invitation.', 401)
    return this.atomic(() => {
      const row = this.get(
        'DELETE FROM tickets WHERE key=? AND expires>? RETURNING person',
        digest(key),
        Date.now(),
      )
      check(row, 'Invalid or expired invitation.', 401)
      const session = token()
      this.run('DELETE FROM sessions WHERE expires<=?', Date.now())
      this.run(
        'INSERT INTO sessions VALUES(?,?,?)',
        digest(session),
        row.person,
        Date.now() + sessionLifetime,
      )
      return session
    })
  }

  identity(key) {
    if (!validKey(key)) return null
    return (
      this.get(
        'SELECT id,nickname FROM sessions JOIN people ON people.id=sessions.person WHERE key=? AND expires>?',
        digest(key),
        Date.now(),
      ) || null
    )
  }

  logout(key) {
    if (validKey(key)) this.run('DELETE FROM sessions WHERE key=?', digest(key))
  }

  page(id, revision) {
    check(typeof id === 'string' && idPattern.test(id), missing, 404)
    const page = this.get('SELECT * FROM pages WHERE id=?', id)
    check(page, missing, 404)
    if (revision !== undefined) check(revision === page.revision, mismatch, 409)
    return page
  }

  version(id, number) {
    check(Number.isSafeInteger(number) && number > 0, 'Expected a positive version number.')
    const result = this.get(
      'SELECT number,title,body AS html,created FROM versions WHERE page=? AND number=?',
      id,
      number,
    )
    check(result, 'Version unavailable.', 404)
    return result
  }

  draft({ id, base, title, html, find, replace, restore }) {
    return this.atomic(() => {
      let number = 1
      const now = Date.now()
      if (id === undefined) {
        check(
          [base, find, replace, restore].every((v) => v === undefined),
          'Create a page with a title and HTML.',
        )
        id = randomUUID()
        this.run("INSERT INTO pages VALUES(?,1,NULL,1,'restricted',?)", id, now)
      } else {
        const page = this.page(id)
        check(base === page.head, mismatch, 409)
        number = page.head + 1
        check(
          [html, find, restore].filter((v) => v !== undefined).length === 1,
          'Specify HTML, one exact edit or a version to restore.',
        )
        check(replace === undefined || find !== undefined, 'An exact edit requires both find and replace.')
        const previous = this.version(id, restore === undefined ? base : restore)
        title ??= previous.title
        if (restore !== undefined) html = previous.html
        if (find !== undefined) {
          check(
            typeof find === 'string' && find && typeof replace === 'string',
            'Provide exact text and replacement text.',
          )
          const at = previous.html.indexOf(find)
          check(
            at !== -1 && at === previous.html.lastIndexOf(find),
            'The search text must occur exactly once.',
            409,
          )
          html = previous.html.slice(0, at) + replace + previous.html.slice(at + find.length)
        }
        this.run('UPDATE pages SET head=?,revision=revision+1,updated=? WHERE id=?', number, now, id)
      }
      title = label(title)
      this.run('INSERT INTO versions VALUES(?,?,?,?,?)', id, number, title, content(html), now)
      return { id, title, version: number, published: this.page(id).live }
    })
  }

  list() {
    return this.all(`SELECT p.*,v.title,
      (SELECT count(*) FROM requests r WHERE r.page=p.id AND NOT r.declined) AS pending
      FROM pages p JOIN versions v ON v.page=p.id AND v.number=p.head ORDER BY p.updated DESC,p.rowid DESC`)
  }

  details(id) {
    const page = this.page(id)
    const versions = this.all(
      'SELECT number,title,created FROM versions WHERE page=? ORDER BY number DESC',
      id,
    )
    const members = this.all(
      `SELECT m.id,m.nickname,COALESCE(a.rule,'inherit') AS rule,r.id AS request
      FROM people m LEFT JOIN access a ON a.person=m.id AND a.page=?
      LEFT JOIN requests r ON r.person=m.id AND r.page=? AND NOT r.declined
      WHERE m.id<>? ORDER BY r.created DESC,m.nickname COLLATE NOCASE`,
      id,
      id,
      ownerId,
    )
    return { ...page, title: versions[0].title, versions, members }
  }

  canRead(page, person) {
    if (!page.live) return false
    if (person === ownerId) return true
    const entry = this.get(
      `SELECT a.rule FROM people m LEFT JOIN access a ON a.person=m.id AND a.page=?
      WHERE m.id=?`,
      page.id,
      person,
    )
    return !!entry && (entry.rule === 'view' || (entry.rule !== 'block' && page.sharing === 'team'))
  }

  view(id, person) {
    const page = this.page(id)
    check(page.live, missing, 404)
    if (!this.canRead(page, person)) {
      const request = this.get('SELECT declined FROM requests WHERE page=? AND person=?', id, person)
      return { status: request?.declined ? 'declined' : request ? 'pending' : 'restricted' }
    }
    const info = this.get(
      'SELECT title,number AS version FROM versions WHERE page=? AND number=?',
      id,
      page.live,
    )
    return { status: 'open', ...info }
  }

  render(id, person, version, preview) {
    const page = this.page(id)
    if (preview) check(person === ownerId, missing, 404)
    else check(page.live === version && this.canRead(page, person), missing, 404)
    return this.version(id, version).html
  }

  request(id, person) {
    return this.atomic(() => {
      const page = this.page(id)
      check(page.live, missing, 404)
      if (!this.canRead(page, person)) {
        const op = this.run(
          `INSERT INTO requests(id,page,person,created) VALUES(?,?,?,?)
          ON CONFLICT(page,person) DO UPDATE SET id=excluded.id,created=excluded.created,declined=0
          WHERE requests.declined=1`,
          randomUUID(),
          id,
          person,
          Date.now(),
        )
        if (op.changes) this.bump(id)
      }
      return this.view(id, person)
    })
  }

  bump(id) {
    this.run('UPDATE pages SET revision=revision+1,updated=? WHERE id=?', Date.now(), id)
  }

  // All audience changes and publication use the version of the control panel that the author reviewed.
  change({ id, revision, action, version, sharing, person, rule, nickname, request, approve }) {
    return this.atomic(() => {
      check(Number.isSafeInteger(revision), 'Reload this page to continue.', 409)
      const page = this.page(id, revision)
      let ticket
      switch (action) {
        case 'publish':
          check(version === page.head, mismatch, 409)
          this.run('UPDATE pages SET live=head WHERE id=?', id)
          break
        case 'unpublish':
          this.run('UPDATE pages SET live=NULL WHERE id=?', id)
          this.run('DELETE FROM requests WHERE page=?', id)
          break
        case 'scope':
          check(['team', 'restricted'].includes(sharing), 'Unknown sharing scope.')
          this.run('UPDATE pages SET sharing=? WHERE id=?', sharing, id)
          if (sharing === 'team')
            this.run(
              `DELETE FROM requests WHERE page=? AND person NOT IN
            (SELECT person FROM access WHERE page=? AND rule='block')`,
              id,
              id,
            )
          break
        case 'invite':
          nickname = label(nickname, 48)
          check(
            !this.get('SELECT id FROM people WHERE nickname=?', nickname),
            'This name is already in use.',
            409,
          )
          person = randomUUID()
          this.run('INSERT INTO people VALUES(?,?,?)', person, nickname, Date.now())
          this.run("INSERT INTO access VALUES(?,?,'view')", id, person)
          // A new member changes who can read other team-wide pages, too.
          this.run("UPDATE pages SET revision=revision+1 WHERE id<>? AND sharing='team'", id)
          ticket = this.newTicket(person)
          break
        case 'reissue':
        case 'remove':
        case 'rule':
        case 'review':
          check(
            typeof person === 'string' &&
              person !== ownerId &&
              this.get('SELECT id FROM people WHERE id=?', person),
            'Unknown member.',
            404,
          )
          if (action === 'reissue') {
            ticket = this.newTicket(person)
            break
          }
          if (action === 'remove') {
            // Foreign keys invalidate existing sessions, invitations, grants and requests.
            this.run('DELETE FROM people WHERE id=?', person)
            this.run('UPDATE pages SET revision=revision+1 WHERE id<>?', id)
            break
          }
          if (action === 'review') {
            check(
              typeof approve === 'boolean' &&
                typeof request === 'string' &&
                this.get(
                  'SELECT 1 FROM requests WHERE id=? AND page=? AND person=? AND NOT declined',
                  request,
                  id,
                  person,
                ),
              'Request has changed.',
              409,
            )
            if (!approve) {
              this.run('UPDATE requests SET declined=1 WHERE id=?', request)
              break
            }
            rule = 'view'
          }
          if (action === 'rule' || approve) {
            check(['inherit', 'view', 'block'].includes(rule), 'Invalid member permission.')
            this.run('DELETE FROM access WHERE page=? AND person=?', id, person)
            if (rule !== 'inherit') this.run('INSERT INTO access VALUES(?,?,?)', id, person, rule)
          }
          this.run('DELETE FROM requests WHERE page=? AND person=?', id, person)
          break
        default:
          check(false, 'Unknown control.')
      }
      this.bump(id)
      return { page: this.details(id), ticket }
    })
  }
}
