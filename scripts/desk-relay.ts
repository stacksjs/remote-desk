import process from 'node:process'
import { DeskRelay } from 'ts-remote-desk'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3532)
const relay = new DeskRelay({ host, port })

relay.start()
console.log(`[remote-desk-relay] listening on ws://${host}:${relay.port}/desk/ws`)

const stop = () => {
  try {
    relay.stop()
  }
  catch {}
  process.exit(0)
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
