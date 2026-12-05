import { createServer } from './server.ts'

const port = Number(process.env.PORT || 8080)
const server = createServer().listen(port, () => console.log(`tadoku-email listening on :${port}`))

process.on('SIGTERM', () => server.close())
