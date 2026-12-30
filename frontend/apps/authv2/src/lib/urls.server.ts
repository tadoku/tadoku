import { getRequestHeader } from '@tanstack/react-start/server'

const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const hostPattern = new RegExp(`^(?:${label}\\.)*${label}(?::[0-9]{1,5})?$`, 'i')
const labelPattern = new RegExp(`^${label}$`)

export function requestUrls() {
  const web = new URL(process.env.TADOKU_WEB_URL || 'https://tadoku.lab')
  const api = new URL(process.env.TADOKU_API_URL || 'https://tadoku.lab/api/internal')
  for (const url of [web, api]) {
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Invalid Tadoku runtime URL')
    }
  }

  const host = getRequestHeader('host')
  if (host && !hostPattern.test(host)) throw new Error('Invalid account request host')
  const hostname = host?.toLowerCase().replace(/:\d+$/, '')
  const branchDomain = web.hostname === 'tadoku.app' ? 'preview.tadoku.app' : web.hostname
  // authv2 branch hosts stay accepted while authv2.tadoku.app redirects to account.tadoku.app; drop them with it.
  const branchRoot = [`account.${branchDomain}`, `authv2.${branchDomain}`].find(root => hostname?.endsWith(`.${root}`))
  const origin = `${web.protocol}//${host?.toLowerCase() || `account.${web.host}`}`
  if (hostname && branchRoot) {
    const branch = hostname.slice(0, -(branchRoot.length + 1))
    if (!labelPattern.test(branch)) throw new Error('Invalid account branch host')
    web.hostname = `${branch}.${branchDomain}`
    // Only the path: an in-cluster API URL's port must not reach the branch's public host.
    api.href = new URL(api.pathname + api.search, web).href
  }

  // On a branch the bare host serves only the API. Public profiles live on the Webv3 sibling.
  const appUrl = branchRoot ? web.origin.replace(`.${branchDomain}`, `.next.${branchDomain}`) : web.origin
  return { origin, webUrl: web.origin, appUrl, apiUrl: api.href.replace(/\/$/, '') }
}
