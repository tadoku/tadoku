// Signs the perf lab's synthetic JWTs with a key made for one run. The lab's JWKS server publishes the public key;
// the private key never leaves this process.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'

export const seededUser = i => {
  const h = createHash('md5').update(`user-${i}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function labCredentials({ users = 50, sessions = 17, now = Math.floor(Date.now() / 1000), lifetime = 86400 } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const kid = `perf-lab-${randomUUID()}`
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const token = claims => {
    const input = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode({
      iss: 'http://oathkeeper-api/', iat: now, nbf: now, exp: now + lifetime, tenant: 'tadoku/prod', ...claims,
    })}`
    return `${input}.${sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`
  }
  const traits = { display_name: 'Perf lab', email: 'perf-lab@example.test' }

  return {
    jwks: { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }] },
    tokens: {
      // The API takes the subject "guest" as a signed-out visitor, as Oathkeeper sends it.
      guest: token({ sub: 'guest', type: 'user', session: null }),
      users: Array.from({ length: users }, (_, i) => {
        const id = seededUser(i + 2)
        return { id, number: i + 2, token: token({ sub: id, type: 'user', session: { identity: { traits } } }) }
      }),
      sessions: Array.from({ length: sessions }, (_, i) => seededUser(i + 1)),
    },
  }
}
