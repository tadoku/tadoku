// Prove the six routes reach separate session stores. Use a disposable
// account per slot. Never log session cookies, response bodies or passwords.
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const routes = Array.from({ length: 6 }, (_, i) => 'webv3-gate-0000000' + (i + 1))
const api = route => 'https://' + route + '.tadoku.lab/api/internal/identity/'
async function request(route, url, status, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000), redirect: 'manual' })
  assert.equal(response.status, status, url)
  assert.equal(response.headers.get('x-dev-selected'), route, url)
  return response
}

async function check(route) {
  const web = 'https://' + route + '.next.tadoku.lab/'
  const account = 'https://' + route + '.account.tadoku.lab'
  const page = await request(route, web, 200)
  assert.equal(page.headers.get('x-dev-backend'), 'frontend-webv3.tdk-dev-frontend-webv3.svc.cluster.local')
  await page.body.cancel()
  const login = await request(route, account + '/login', 200)
  await login.body.cancel()
  const signup = await request(route, api(route) + 'registration', 201, {
    method: 'POST',
    headers: { Origin: account, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'gate-' + randomUUID() + '@example.com', display_name: 'Gate check', password: 'Pw-' + randomUUID() }),
  })
  const cookie = signup.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  assert.ok(cookie)
  await signup.body?.cancel()
  for (const other of routes) {
    // Send the same cookie explicitly, even across hosts.
    const response = await request(other, api(other) + 'session', 200, { headers: { cookie } })
    const session = await response.json()
    assert.ok(other === route ? session.account?.id : session.account === null, route + ' on ' + other)
  }
  console.log(route + ' reached Webv3 and account. Registration created a session only on its own API.')
}

await Promise.all(routes.map(check))
