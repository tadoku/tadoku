import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { expect, test } from '@playwright/test'

// Sends the request target as written: Playwright resolves it against the base URL, which rewrites `//host` and `/\`.
function send(baseURL: string | undefined, target: string, method = 'GET') {
  const { protocol, hostname, port } = new URL(baseURL!)
  return new Promise<{ status?: number; cacheControl?: string; location?: string; body: string }>((resolve, reject) => {
    const request = (protocol === 'https:' ? https : http)({ hostname, port, path: target, method, timeout: 5_000 }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => (body += chunk))
      response.on('end', () => {
        const { statusCode, headers } = response
        resolve({ status: statusCode, cacheControl: headers['cache-control'], location: headers.location, body })
      })
    })
    request.on('timeout', () => request.destroy(new Error(`no answer for ${target}`)))
    request.on('error', reject)
    request.end()
  })
}

const rejected = { status: 400, cacheControl: 'no-store', body: 'Bad Request\n' }

for (const target of [
  '/assets/%FF',
  '/assets/%E0%A4',
  '/assets/%',
  '//%FF@example.com/ok',
  '//user:%FF@example.com/ok',
  '/\\%FF@example.com/ok',
  '//%FF@localhost/healthz',
]) {
  test(`an undecodable path returns a non-cacheable 400 for ${target}`, async ({ baseURL }) => {
    expect(await send(baseURL, target)).toEqual(rejected)
  })
}

test('an undecodable path in an absolute request target returns a non-cacheable 400', async ({ baseURL }) => {
  expect(await send(baseURL, new URL('/assets/%FF', baseURL).href)).toEqual(rejected)
})

test('a request target that is not a path reaches the app', async ({ baseURL }) => {
  expect((await send(baseURL, new URL('/healthz', baseURL).href)).status).toBe(200)
  expect((await send(baseURL, '*', 'OPTIONS')).status).toBe(404)
})

for (const [target, destination] of [
  ['//foo:bar', '/foo:bar'],
  ['//%25', '/%25'],
  ['///foo:bar?demo=1', '/foo:bar?demo=1'],
]) {
  test(`a decodable path redirects to a single leading slash for ${target}`, async ({ baseURL }) => {
    const response = await send(baseURL, target)
    expect(response.status).toBe(308)
    expect(response.location).toBe(new URL(destination, baseURL).href)
  })
}

test('a malformed escape in the query leaves the path alone', async ({ request }) => {
  const response = await request.get('/healthz?value=%FF')
  expect(response.status()).toBe(200)
})
