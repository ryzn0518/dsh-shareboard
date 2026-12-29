// Local, opt-in probe for a disposable DSH profile. Does not call a provider.
import assert from 'node:assert/strict'

export const name = 'shareboard-verification'
export const inject = ['tools']

export async function apply(ctx) {
  if (process.env.SHAREBOARD_SMOKE !== '1' || !process.env.SHAREBOARD_HOME)
    throw Error('Use an isolated test home.')
  await new Promise((resolve) => setImmediate(resolve))
  const run = async (operation, input) => {
    const tool = ctx.tools.get(`shareboard_${operation}`)
    assert.ok(tool, `${operation} registered`)
    const result = await tool.execute(input, { signal: new AbortController().signal })
    return JSON.parse(result)
  }
  const { id } = await run('create', { title: 'Smoke test', html: '<h1>First</h1>' })
  assert.ok((await run('list', { search: 'smoke' })).some((row) => row.id === id))
  assert.equal((await run('read', { id })).untrustedHtml, '<h1>First</h1>')
  const edit = await run('edit', { id, base: 1, find: 'First', replace: 'Second' })
  assert.equal(edit.version, 2)
  assert.equal(edit.published, null)
  assert.equal((await run('read', { id })).untrustedHtml, '<h1>Second</h1>')
  console.log('SHAREBOARD PASS: 4 host tools, version 2 private')
}
