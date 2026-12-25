// The page budget of scripts/smoke-webv3-image.mjs: what a first visit to a page downloads from the image.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { contest, learner } from './smoke-webv3-fixture.mjs'

/**
 * Per page, the most requests, and the most KiB of scripts, styles, fonts and images, a first visit may take. Text
 * counts gzipped. Each limit leaves about 5 requests and 25 KiB over December 2026. When a feature is worth its size,
 * raise the limit in the pull request that adds it.
 */
const budgets = {
  home: { path: '/', requests: 40, kib: 965 },
  contest: { path: `/contests/${contest.id}/leaderboard/1`, requests: 46, kib: 970 },
  profile: { path: `/profile/${learner.id}/statistics/2026`, requests: 40, kib: 965 },
}
const text = /\.(js|css|svg)$/
const binary = /\.(woff2|png|jpe?g|webp|avif|gif|ico)$/

const { chromium } = createRequire(new URL('../apps/webv3/package.json', import.meta.url))('@playwright/test')

async function measure(browser, base, path) {
  const page = await browser.newPage()
  const urls = new Set()
  page.on('request', request => urls.add(request.url()))
  // Avatars come from TADOKU_WEB_URL's host, which is production: they count as requests but are never sent.
  await page.route(url => url.origin !== base, route => route.abort())
  const answer = await page.goto(base + path)
  assert.equal(answer.status(), 200, `${path} answered ${answer.status()}`)
  // The fixture's announcement, in bold here, arrives last: after hydration, it brings the Markdown chunk.
  await page.getByText('container fixture', { exact: true }).waitFor()
  await page.waitForLoadState('networkidle')
  await page.close()

  let bytes = 0
  const downloads = {}
  for (const url of urls) {
    const { origin, pathname } = new URL(url)
    downloads[url] = null
    if (origin !== base || !(text.test(pathname) || binary.test(pathname))) continue
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) })
    assert(response.ok, `${pathname} answered ${response.status}`)
    const body = Buffer.from(await response.arrayBuffer())
    downloads[url] = text.test(pathname) ? gzipSync(body).length : body.length
    bytes += downloads[url]
  }
  return { requests: urls.size, kib: Math.ceil(bytes / 1024), downloads }
}

/** Measures every page before failing, so one run reports each page over its budget, and keeps page-budget.json. */
export async function checkPageBudgets(base, artifacts) {
  const browser = await chromium.launch()
  const pages = {}
  const over = []
  try {
    for (const [name, { path, ...budget }] of Object.entries(budgets)) {
      const page = await measure(browser, base, path)
      pages[name] = { path, budget, ...page }
      console.log(`Page budget, ${name}: ${page.requests} of ${budget.requests} requests, ${page.kib} of ${budget.kib} KiB`)
      if (page.requests > budget.requests) over.push(`${name} makes ${page.requests} requests, over its ${budget.requests}`)
      if (page.kib > budget.kib) over.push(`${name} downloads ${page.kib} KiB, over its ${budget.kib}`)
    }
  } finally {
    await browser.close()
    await writeFile(`${artifacts}/page-budget.json`, JSON.stringify(pages, null, 2))
  }
  assert(!over.length, `Pages are over budget; page-budget.json lists every request with its bytes:\n${over.join('\n')}`)
}
