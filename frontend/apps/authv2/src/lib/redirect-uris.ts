/** The most redirect URLs an app can list, as the identity API allows. */
export const maxRedirectUris = 10

const fullUrl = 'Enter a full URL, like https://example.com/callback'
const unprintable = /[\s\p{Cc}]/u
const badEscape = /%(?![0-9a-f]{2})/i

/**
 * The host of a URL's authority without its port, or undefined when Go's url.Parse would refuse the authority: an
 * unclosed IPv6 literal or a port that isn't digits.
 */
function hostname(authority: string) {
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']')
    if (close < 0 || !/^(:\d*)?$/.test(authority.slice(close + 1))) return undefined
    return authority.slice(1, close)
  }
  const colon = authority.lastIndexOf(':')
  if (colon < 0) return authority
  return /^:\d*$/.test(authority.slice(colon)) ? authority.slice(0, colon) : undefined
}

/**
 * Why the identity API would refuse a trimmed redirect URL, or undefined when it accepts it. Mirrors
 * parseRedirectURIs and validRedirectURI in services/tadoku-api/features/oauth/domain.go, which stay authoritative: an
 * absolute URL without a wildcard, fragment, user name, whitespace or control character, at most 2,048 bytes, that is
 * https with a host, http on 127.0.0.1 or ::1, or a private-use scheme with a dot and a host or path (RFC 8252).
 */
export function redirectUriProblem(value: string): string | undefined {
  if (value.includes('*')) return 'Wildcards aren’t allowed. Add each URL.'
  if (unprintable.test(value)) return 'Remove spaces'
  if (new TextEncoder().encode(value).length > 2048) return 'Use 2,048 bytes or fewer'
  if (value.includes('#')) return 'Remove the #fragment'
  // Go reads the scheme case-insensitively; anything after it that doesn't start with "/" is opaque, which it refuses.
  const parts = /^([a-z][a-z0-9+.-]*):(\/.*)?$/i.exec(value)
  if (!parts?.[1]) return fullUrl
  const scheme = parts[1].toLowerCase()
  const rest = parts[2] ?? ''
  const authority = rest.startsWith('//') ? rest.slice(2).replace(/[/?].*$/, '') : ''
  const path = rest.startsWith('//') ? rest.slice(2 + authority.length) : rest
  if (authority.includes('@')) return 'Remove the user name and password'
  const host = hostname(authority)
  if (host === undefined || badEscape.test(authority + path.replace(/\?.*$/, ''))) return fullUrl
  if (scheme === 'https') return host ? undefined : 'Add a host'
  if (scheme === 'http') {
    if (host.toLowerCase() === 'localhost') return 'Use 127.0.0.1 or [::1] instead of localhost'
    return host === '127.0.0.1' || host === '::1' ? undefined : 'Use https. http works only on 127.0.0.1 or [::1]'
  }
  if (!scheme.includes('.') || scheme.split('.').includes('')) {
    return 'Use https, or a custom scheme with a dot, like com.example.app:/callback'
  }
  return authority || path ? undefined : 'Add a path, like com.example.app:/callback'
}

/** An http URL on a loopback IP, which an app without a secret may use on any port and path without listing it. */
export function isLoopback(value: string) {
  return /^http:\/\/(127\.0\.0\.1|\[::1\])(:\d*)?([/?]|$)/i.test(value) && !redirectUriProblem(value)
}
