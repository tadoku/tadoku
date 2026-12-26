import { expect, test } from '@playwright/test'

for (const path of ['/assets/%FF', '/assets/%E0%A4', '/assets/%']) {
  test(`an undecodable path returns a non-cacheable 400 for ${path}`, async ({ request }) => {
    const response = await request.get(path, { timeout: 5_000 })
    expect(response.status()).toBe(400)
    expect(response.headers()['cache-control']).toBe('no-store')
    expect(await response.text()).toBe('Bad Request\n')
  })
}

test('a malformed escape in the query leaves the path alone', async ({ request }) => {
  const response = await request.get('/healthz?value=%FF')
  expect(response.status()).toBe(200)
})
