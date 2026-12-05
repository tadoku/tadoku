#!/usr/bin/env node
// Signs a synthetic Tadoku API E2E fixture token with a new RSA key, appends the key's public JWK to
// services/tadoku-api/e2e/testdata/authentication.jwks.json and prints the token for a request.http file.
//
// Usage: node tools/e2e/sign-fixture-token.mjs [--claims '<json>']
//
// --claims replaces top-level claims of the default user token below, such as
// '{"sub": "<uuid>", "type": "guest"}'. Reuse an existing signed request when only relationships change, and
// sign again instead of editing a token's claims by hand, which invalidates its signature. The private key is
// discarded; fixtures never use production keys or tokens.
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { claims: { type: 'string', default: '{}' }, help: { type: 'boolean' } } })
if (values.help) {
  process.stdout.write(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport ')[0].replace(/^#!.*\n/, '').replace(/^\/\/ ?/gm, ''))
  process.exit(0)
}

const jwksPath = fileURLToPath(new URL('../../services/tadoku-api/e2e/testdata/authentication.jwks.json', import.meta.url))
const claims = {
  iss: 'http://oathkeeper-api/',
  sub: '22222222-2222-4222-8222-222222222222',
  // The fixture verification instant that TestMain pins jwt.TimeFunc to.
  iat: 1789214400,
  nbf: 1789214400,
  exp: 1789218000,
  type: 'user',
  tenant: 'tadoku/prod',
  session: { identity: { traits: { display_name: 'Fixture User', email: 'fixture@example.test' } } },
  ...JSON.parse(values.claims),
}

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const kid = `tadoku-fixture-${randomUUID()}`
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const signingInput = `${encode({ alg: 'RS256', typ: 'JWT', kid })}.${encode(claims)}`
const signature = sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url')

const jwks = JSON.parse(readFileSync(jwksPath, 'utf8'))
jwks.keys.push({ ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' })
writeFileSync(jwksPath, `${JSON.stringify(jwks, null, 2)}\n`)
process.stdout.write(`${signingInput}.${signature}\n`)
