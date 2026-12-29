import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { openStore } from '../src/store.js'
import { buildServer } from '../src/server.js'
import { executeTool, specs } from '../src/tools.js'

const home = await mkdtemp(join(tmpdir(), 'shareboard-browser-'))
const snaps = process.env.SCREENSHOTS
if (snaps) await mkdir(snaps, { recursive: true })
const listen = async (server, port) => {
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
const tmp = createServer()
const port = await listen(tmp, 0)
await new Promise((resolve) => tmp.close(resolve))
const origin = `http://127.0.0.1:${port}`
const db = openStore(home)
const server = buildServer(db, { origin })
await listen(server, port)
const errors = []
const outbound = []
let browser

async function page(locale = 'en-US', width = 1440, height = 950) {
  const ctx = await browser.newContext({ locale, viewport: { width, height }, colorScheme: 'light' })
  // Do not use the user's clipboard in a browser test.
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    })
  })
  await ctx.route('**/*', (r) => {
    if (new URL(r.request().url()).origin === origin) return r.continue()
    outbound.push(new URL(r.request().url()).hostname)
    return r.abort()
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6500)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  return p
}
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const snap = async (p, file) => {
  if (snaps) await p.screenshot({ path: join(snaps, `${file}.png`), animations: 'disabled' })
}
const inside = (p) => p.frameLocator('iframe')
async function login(p, url, label = 'Continue') {
  await p.goto(url)
  await btn(p, label).click()
  await p.waitForURL(url.split('#')[0])
  assert.equal(p.url().includes('join='), false)
}
async function invite(p, name) {
  await p.getByPlaceholder('Member name').fill(name)
  await btn(p, 'Invite member').click()
  const value = await p.getByLabel('One-time sign-in link', { exact: true }).inputValue()
  assert.ok(value.startsWith(`${origin}/p/`))
  await btn(p, 'Close').click()
  return value
}
async function widthCheck(p) {
  const ok = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  assert.ok(ok, 'No outer horizontal overflow')
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const author = await page()
  await login(author, `${origin}/#join=${db.issue()}`)
  await btn(author, 'Try the sample').waitFor()
  await snap(author, 'welcome')
  await btn(author, 'Try the sample').click()
  await inside(author).getByText('Year in print').waitFor()
  const id = author.url().split('/').at(-1)
  const live = `${origin}/p/${id}`
  const read = await page()
  await read.goto(live)
  await read.getByText('This page belongs to a team').waitFor()
  assert.equal(await read.locator('iframe').count(), 0)
  await snap(author, 'draft')
  const all = await inside(author).locator('#total').textContent()
  await btn(inside(author), 'Online').click()
  assert.notEqual(await inside(author).locator('#total').textContent(), all)
  await btn(author, 'Publish v1').click()
  await btn(author, 'Confirm publish').click()
  await btn(author, 'Share').waitFor()
  await btn(author, 'Copy link').click()
  await author.getByText('Link copied.', { exact: false }).waitFor()
  assert.equal(await author.evaluate(() => window.copied), live)
  await snap(author, 'published')
  await btn(author, 'Share').click()
  const ticket = await invite(author, 'Riley')
  await login(read, ticket)
  await inside(read).getByText('Year in print').waitFor()
  assert.equal(await inside(read).locator('#total').textContent(), all)
  assert.equal(await read.locator('aside').count(), 0)
  await snap(read, 'reader')
  const iframe = read.frames().find((f) => f.parentFrame())
  assert.ok(
    await iframe.evaluate(() => {
      try {
        return !window.parent.document
      } catch {
        return true
      }
    }),
  )
  assert.ok(
    await iframe.evaluate(() => {
      try {
        return !document.cookie
      } catch {
        return true
      }
    }),
  )
  console.log('OK  Sample, publication, copied URL, invitation, independent filtering and frame isolation')

  await author.getByLabel('Permission for Riley').selectOption('inherit')
  await author.getByText('Permission updated', { exact: true }).waitFor()
  await read.reload()
  await btn(read, 'Request access').click()
  await read.getByText('Request sent', { exact: true }).waitFor()
  await btn(author, 'Preview').click()
  await btn(author, 'Review requests (1)').click()
  await btn(author, 'Approve').waitFor()
  await snap(author, 'sharing')
  await btn(author, 'Decline').click()
  await btn(author, 'Decline').waitFor({ state: 'detached' })
  await read.reload()
  await read.getByText('Request declined', { exact: true }).waitFor()
  await btn(read, 'Request again').click()
  await read.getByText('Request sent', { exact: true }).waitFor()
  await author.bringToFront()
  await btn(author, 'Refresh pages').click()
  await btn(author, 'Approve').click()
  await read.bringToFront()
  await inside(read).getByText('Year in print').waitFor({ timeout: 12000 })
  console.log('OK  Grant removed, request filed, owner approved, same reader tab reopened')

  const editing = specs.find((s) => s.name === 'shareboard_edit')
  executeTool(editing, { id, base: 1, find: 'Year in print', replace: 'Revised report' }, { home, origin })
  await read.reload()
  await inside(read).getByText('Year in print').waitFor()
  await btn(author, 'Preview').click()
  await inside(author).getByText('Revised report').waitFor()
  await btn(author, 'Publish v2').click()
  await btn(author, 'Confirm publish').click()
  await btn(author, 'Share').waitFor()
  await read.reload()
  assert.equal(read.url(), live)
  await inside(read).getByText('Revised report').waitFor()
  await btn(author, 'Versions').click()
  await btn(author, 'Restore draft').click()
  await inside(author).getByText('Year in print').waitFor()
  await btn(author, 'Publish v3').waitFor()
  await read.reload()
  await inside(read).getByText('Revised report').waitFor()
  console.log('OK  Agent draft held back, same-link update and non-destructive restore')

  await author.bringToFront()
  await btn(author, '＋ New').click()
  await author.locator('input[type=file]').setInputFiles({
    name: 'Launch flow.html',
    mimeType: 'text/html',
    buffer: Buffer.from(
      '<!doctype html><h1>Plan → Build → Review</h1><button onclick="this.textContent=123">Select</button>',
    ),
  })
  await btn(author, 'Save draft').click()
  await inside(author).getByText('Plan → Build → Review').waitFor()
  await btn(inside(author), 'Select').click()
  await inside(author).getByText('123').waitFor()
  await btn(author, 'Edit').click()
  await author.getByLabel('HTML source').fill('<h1>Second draft</h1>')
  await btn(author, 'Save new version').click()
  await inside(author).getByText('Second draft').waitFor()
  const second = author.url().split('/').at(-1)
  await btn(author, 'Publish v2').click()
  await btn(author, 'Confirm publish').click()
  await btn(author, 'Share').click()
  await author.getByLabel('Link access', { exact: true }).selectOption('team')
  await author.getByLabel('Link access', { exact: true }).waitFor()
  await author.waitForFunction(
    () => document.querySelector('select[aria-label="Link access"]').value === 'team',
  )
  await read.goto(`${origin}/p/${second}`)
  await inside(read).getByText('Second draft').waitFor()
  await author.getByLabel('Permission for Riley').selectOption('block')
  await author.waitForFunction(
    () => document.querySelector('select[aria-label="Permission for Riley"]').value === 'block',
  )
  await read.reload()
  await btn(read, 'Request access').waitFor()
  assert.equal(await read.locator('iframe').count(), 0)
  await read.goto(live)
  await inside(read).getByText('Revised report').waitFor()
  console.log('OK  A blocked reader lost team-wide page access but kept their other grant')
  await author.goto(`${origin}/manage/${id}`)
  await inside(author).getByText('Year in print').waitFor()
  await btn(author, '中文').click()
  await btn(author, '发布 v3').waitFor()
  await inside(author).getByText('Year in print').waitFor()
  await snap(author, 'workspace-zh')
  await widthCheck(author)
  await btn(author, '分享设置').click()
  await btn(author, '邀请成员').waitFor()
  await snap(author, 'sharing-zh')
  await author.setViewportSize({ width: 390, height: 844 })
  await widthCheck(author)
  await snap(author, 'narrow')
  await btn(author, '下线').click()
  await author.getByText('发布后可复制固定链接。').waitFor()
  await read.reload()
  await read.getByText('Page unavailable', { exact: true }).waitFor()
  assert.equal(await read.locator('iframe').count(), 0)
  console.log('OK  HTML upload, source edit, Chinese UI, narrow layout and unpublish')
  assert.deepEqual(errors, [])
  assert.deepEqual(outbound, [])
} finally {
  if (browser) await browser.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  db.close()
  await rm(home, { recursive: true, force: true })
}
