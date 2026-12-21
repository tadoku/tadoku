import { createServer, request as forward } from 'node:http'
import { connect } from 'node:net'
import { fixture, host, seedConsent, state, type Answer, type Scope } from './oauth-fixture'

// The OAuth fixture API on its own, for looking at the consent and device pages by hand (see README.md). Never a test.
// Device codes pick the case: XMHT-FKJH a first connection, MORE-ACCS more access, EXPD-CODE an expired code;
// an authorize request asking for logs:write is a return visit from the code page.
const shiori = (scopes: Scope[], granted: Scope[] = []) =>
  ({ ...seedConsent(), app_name: 'Shiori', owner_display_name: 'antonve', scopes, granted_scopes: granted })
const devices: Record<string, Answer> = {
  XMHTFKJH: { status: 200, body: shiori(['profile:read', 'logs:read', 'logs:write']) },
  MOREACCS: { status: 200, body: shiori(['profile:read', 'logs:read', 'logs:write'], ['profile:read']) },
  EXPDCODE: { status: 400, body: { code: 'device_code_expired', message: 'expired' } },
}
Object.defineProperties(state, {
  device: { get: () => devices[(state.deviceFinds.at(-1) ?? '').toUpperCase().replace(/[^A-Z]/g, '')] ?? devices.XMHTFKJH },
  find: {
    get: () => ({
      status: 200,
      body: {
        consent: decodeURIComponent(state.finds.at(-1) ?? '').includes('logs:write')
          ? { ...seedConsent(), reviewed: true, scopes: ['profile:read', 'logs:write'], granted_scopes: ['profile:read'], code_page: true }
          : seedConsent(),
      },
    }),
  },
})
const port = Number(process.env.PORT || 5195)
fixture.listen(port, '127.0.0.1', () => console.log(`OAuth fixture API on http://127.0.0.1:${port}`))

// Allow, Deny and Switch account accept only a Tadoku account host, so with PROXY_PORT and AUTHV2_PORT set, a preview
// URL reaches the authv2 server through this proxy as the account host, and its redirects come back to the preview URL.
const proxyPort = Number(process.env.PROXY_PORT)
const upstream = Number(process.env.AUTHV2_PORT)
const account = `https://${host}`
if (proxyPort && upstream) {
  createServer((request, response) => {
    const preview = `https://${request.headers['x-forwarded-host'] ?? request.headers.host}`
    const headers = { ...request.headers, host, ...(request.headers.origin === preview ? { origin: account } : {}) }
    request.pipe(forward({ host: '127.0.0.1', port: upstream, method: request.method, path: request.url, headers }, answer => {
      const location = answer.headers.location?.replace(account, preview)
      response.writeHead(answer.statusCode ?? 502, { ...answer.headers, ...(location ? { location } : {}) })
      answer.pipe(response)
    }).on('error', () => response.writeHead(502).end()))
  }).on('upgrade', (request, socket, head) => {
    // Vite's live reload socket, passed through unchanged.
    const server = connect(upstream, '127.0.0.1', () => {
      const lines = Object.entries(request.headers).map(([name, value]) => `${name}: ${value}`)
      server.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
      server.write(head)
      socket.pipe(server).pipe(socket)
    }).on('error', () => socket.destroy())
  }).listen(proxyPort, '127.0.0.1', () => console.log(`Preview proxy on http://127.0.0.1:${proxyPort} to ${upstream}`))
}
