import { expect, test } from './logging-fixtures'

for (const path of ['/pages/%FF', '/assets/%E0%A4', '/%']) {
  test(`an undecodable path returns a non-cacheable 400 for ${path}`, async ({ page }) => {
    const response = await page.goto(path)
    expect(response?.status()).toBe(400)
    expect(response?.headers()['cache-control']).toBe('no-store')
    expect(response?.headers()['content-type']).toMatch(/^text\/plain\b/)
    expect(await response?.text()).toBe('Bad Request\n')
  })
}

test('a malformed escape in the query leaves the path alone', async ({ page }) => {
  const response = await page.goto('/healthz?value=%FF')
  expect(response?.status()).toBe(200)
  expect(await response?.text()).toBe('ok\n')
})
