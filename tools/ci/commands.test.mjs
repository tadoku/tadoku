// Smoke-tests the commands whose --help replaced documentation: each prints its help, and sign-fixture-token signs a
// token that verifies against the JWK it appends. Run: node --test tools/ci/commands.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createPublicKey, verify } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
// The seed's overrides are fixed, so the help output does not depend on the caller's environment.
const env = { ...process.env, TADOKU_DEV_ADMIN_EMAIL: 'admin@example.test', TADOKU_DEV_READER_EMAIL: 'reader@example.test' }
const run = (command, args) => spawnSync(command, args, { cwd: root, encoding: 'utf8', env })

for (const [command, args, expected] of [
  ['scripts/dev/seed-db.sh', ['--help'], /Dev Admin +admin@example\.test +Administrator +0{8}-0{4}-4000-8000-0{11}1/],
  ['scripts/dev/install-dev-cli.sh', ['--help'], /\.dev\/dev-cli-version/],
  ['scripts/dev/branch-db', ['--help'], /WITH \(FORCE\)/],
  ['scripts/dev/probe-route', ['--help'], /X-Dev-Proxy-Backend/],
  ['bash', ['scripts/dev/bootstrap-gitops-secrets.sh', '--help'], /--approved-by/],
  ['scripts/dev/activate-base.sh', ['--help'], /data-disposition decision/],
  ['scripts/dev/base-doctor.sh', ['--help'], /Oathkeeper wave/],
  ['scripts/clean-branch-images.sh', ['--help'], /Manage Actions access/],
  ['frontend/scripts/bump-transitive.sh', ['--help'], /pnpm\.overrides/],
  ['scripts/update-e2e-goldens.sh', ['--help'], /-update-goldens|golden\.http/],
  ['node', ['tools/e2e/sign-fixture-token.mjs', '--help'], /--claims/],
  ['make', ['--no-print-directory', 'help'], /dev-seed/],
  ['node', ['frontend/scripts/smoke-webv3-image.mjs', '--help'], /docker build .*apps\/webv3\/Dockerfile/],
  ['node', ['frontend/scripts/smoke-webv3-heap.mjs', '--help'], /two batches in a row/],
  ['scripts/ops/identity-db-recovery', ['--help'], /never makes/],
  ['scripts/ops/identity-health', ['--help'], /real sign-in works/],
  ['scripts/ops/verify-identity-gateway', ['--help'], /trusted tenant/],
  ['tools/queryclimb/qualify.sh', ['--help'], /aa_page/],
]) {
  test(`${[command, ...args].join(' ')} prints its help`, () => {
    const result = run(command, args)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, expected)
  })
}

test('sign-fixture-token signs a token that verifies against the JWK it appends', () => {
  const tree = mkdtempSync(join(tmpdir(), 'sign-fixture-token-'))
  try {
    const script = join(tree, 'tools/e2e/sign-fixture-token.mjs')
    const jwks = join(tree, 'services/tadoku-api/e2e/testdata/authentication.jwks.json')
    mkdirSync(dirname(script), { recursive: true })
    mkdirSync(dirname(jwks), { recursive: true })
    copyFileSync(join(root, 'tools/e2e/sign-fixture-token.mjs'), script)
    writeFileSync(jwks, '{"keys": [{"kid": "existing"}]}\n')

    const result = spawnSync('node', [script, '--claims', '{"type": "guest"}'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const [header, payload, signature] = result.stdout.trim().split('.')
    const { kid } = JSON.parse(Buffer.from(header, 'base64url').toString())
    assert.equal(JSON.parse(Buffer.from(payload, 'base64url').toString()).type, 'guest')
    const keys = JSON.parse(readFileSync(jwks, 'utf8')).keys
    assert.deepEqual(keys.map(key => key.kid), ['existing', kid])
    const key = createPublicKey({ key: keys[1], format: 'jwk' })
    assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url')))
  } finally {
    rmSync(tree, { recursive: true, force: true })
  }
})
