const sent = new Set<string>()

/**
 * Reports a failure the page told the visitor about to Webv3's `/client-error` on `webUrl`, which logs it as a
 * `client_error` line of kind `handled`. Each message is sent once per page load, at most five in all.
 */
export function reportHandledFailure(webUrl: string, message: string) {
  message = message.slice(0, 500)
  if (sent.size >= 5 || sent.has(message)) return
  sent.add(message)
  // A `VITE_` variable is inlined at build time; see the Dockerfile.
  const build = String(import.meta.env.VITE_BUILD_ID || 'dev').slice(0, 64)
  // oxlint-disable-next-line tadoku/no-raw-api-call -- Reports go to Webv3's /client-error route, which validates and logs them; they never reach Tadoku API.
  navigator.sendBeacon?.(`${webUrl}/client-error`, JSON.stringify({ kind: 'handled', message, path: location.pathname.slice(0, 500), build }))
}
