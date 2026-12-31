import { accessSync, constants, statSync } from 'node:fs'
// oxlint-disable-next-line tadoku/no-raw-api-call -- Only isIP, to validate a configured host; nothing here opens a connection.
import { isIP } from 'node:net'
// Load jsdom before Nitro listens. Its synchronous import on the first announcement read stalls health probes.
import 'jsdom'
import { definePlugin } from 'nitro'
import { recordStartup } from '../../src/lib/log.server'
import { runtimeOrigins } from '../../src/lib/urls.server'

/** Checks every runtime variable before the server listens, so a bad value stops the container instead of failing pages. */
function runtimeEnvErrors() {
  const errors: string[] = []
  try {
    runtimeOrigins()
  } catch (error) {
    errors.push((error as Error).message)
  }

  const { PORT, HOST, SERVER_SHUTDOWN_TIMEOUT, NODE_EXTRA_CA_CERTS } = process.env
  if (PORT !== undefined && !(/^\d{1,5}$/.test(PORT) && Number(PORT) >= 1 && Number(PORT) <= 65535)) {
    errors.push('PORT must be a port number from 1 to 65535')
  }
  if (HOST !== undefined && HOST !== 'localhost' && !isIP(HOST)) {
    errors.push('HOST must be an IP address or localhost')
  }
  if (SERVER_SHUTDOWN_TIMEOUT !== undefined && !/^[1-9]\d{0,3}$/.test(SERVER_SHUTDOWN_TIMEOUT)) {
    errors.push('SERVER_SHUTDOWN_TIMEOUT must be a whole number of seconds')
  }
  if (NODE_EXTRA_CA_CERTS) {
    try {
      accessSync(NODE_EXTRA_CA_CERTS, constants.R_OK)
      if (!statSync(NODE_EXTRA_CA_CERTS).isFile()) errors.push('NODE_EXTRA_CA_CERTS must name a readable file')
    } catch (error) {
      errors.push(`NODE_EXTRA_CA_CERTS must name a readable file: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return errors
}

export default definePlugin(() => {
  const errors = runtimeEnvErrors()
  if (errors.length === 0) {
    recordStartup()
    return
  }

  process.stderr.write(`Webv3 cannot start: ${errors.join('; ')}\n`)
  process.exit(1)
})
