import type { AddressInfo } from 'node:net'
import { createServer } from './server.ts'

const server = createServer().listen(Number(process.env.PORT || 8080), () => {
  console.log(`tadoku-email listening on :${(server.address() as AddressInfo).port}`)
})

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close())
