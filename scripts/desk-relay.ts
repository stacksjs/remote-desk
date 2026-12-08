import process from 'node:process'
import { HardenedDeskRelay } from '../app/Support/hardened-relay'

const host = (process.env.HOST || '127.0.0.1').trim()
const rawPort = Number.parseInt(process.env.PORT || '3532', 10)
if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
  console.error(`[remote-desk-relay] invalid PORT: ${JSON.stringify(process.env.PORT)}`)
  process.exit(1)
}

const relay = new HardenedDeskRelay({ host, port: rawPort })

relay.start()
console.log(`[remote-desk-relay] listening on ws://${host}:${relay.port}/desk/ws`)

let stopping = false
const stop = () => {
  if (stopping)
    return
  stopping = true
  try {
    relay.stop()
  }
  catch {}
  process.exit(0)
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('SIGHUP', stop)
