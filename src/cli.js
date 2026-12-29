#!/usr/bin/env node
import { configuration } from './settings.js'
import { openStore } from './store.js'
import { buildServer } from './server.js'

function run(command) {
  if (!['serve', 'login'].includes(command)) {
    console.log(`Usage: dsh-shareboard [serve | login]

serve   Run the viewer on loopback (default port 4178)
login   Print a one-time publisher sign-in URL

Start the viewer directly, outside the DSH plugin manager.
"\${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/.bin/dsh-shareboard" serve`)
    if (!['help', '-h', '--help'].includes(command)) process.exitCode = 1
    return
  }
  const config = configuration()
  const db = openStore(config.home)
  const login = () =>
    console.log(`Private publisher sign-in (one use, 15 min)\n${config.origin}/#join=${db.issue()}`)
  if (command === 'login') {
    try {
      login()
    } finally {
      db.close()
    }
    return
  }
  const server = buildServer(db, config)
  server.on('error', (error) => {
    console.error('Could not start Shareboard:', error.code)
    db.close()
    process.exitCode = 1
  })
  server.listen(config.port, '127.0.0.1', () => {
    console.log(`Shareboard is serving ${config.origin}`)
    if (process.stdout.isTTY && config.origin.startsWith('http://')) login()
    else
      console.log('Run dsh plugin --profile web exec dsh-shareboard login in a private terminal to sign in.')
  })
  let closing = false
  function stop() {
    if (closing) return
    closing = true
    server.close(() => db.close())
    server.closeIdleConnections()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

try {
  run(process.argv[2] || 'serve')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
