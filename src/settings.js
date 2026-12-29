import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

export const maxBytes = 10 * 1024 * 1024
export const ownerId = 'publisher'
export const sessionLifetime = 30 * 24 * 60 * 60 * 1000
export const ticketLifetime = 15 * 60 * 1000

export class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(condition, message, status = 400) {
  if (!condition) throw new Problem(status, message)
}

export function configuration(env = process.env) {
  const port = Number(env.SHAREBOARD_PORT || '4178')
  check(Number.isInteger(port) && port >= 1 && port <= 65535, 'Expected a valid SHAREBOARD_PORT.')
  const home = env.SHAREBOARD_HOME || join(homedir(), '.dsh-shareboard')
  check(isAbsolute(home), 'SHAREBOARD_HOME must be an absolute directory.')
  const local = `http://127.0.0.1:${port}`
  const origin = env.SHAREBOARD_ORIGIN || local
  const url = new URL(origin)
  check(
    origin === url.origin && (origin === local || url.protocol === 'https:'),
    'Use the default loopback address or an HTTPS origin without a path or trailing slash.',
  )
  return { port, home, origin }
}

export function label(value, length = 100) {
  check(
    typeof value === 'string' &&
      value.trim().length &&
      value.trim().length <= length &&
      !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value),
    `Choose a non-empty, single-line name up to ${length} characters.`,
  )
  return value.trim()
}

export function content(html) {
  check(typeof html === 'string' && html.trim() && !html.includes('\0'), 'Expected non-empty HTML text.')
  check(Buffer.byteLength(html) <= maxBytes, 'HTML must be at most 10 MiB.', 413)
  return html
}
