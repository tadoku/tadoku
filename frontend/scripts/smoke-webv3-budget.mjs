// The page budget of scripts/smoke-webv3-image.mjs: what a first visit to a page downloads from the image, and how long it takes.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { contest, learner } from './smoke-webv3-fixture.mjs'

/**
 * Per page, the most requests, and the most KiB of scripts, styles, fonts and images, a first visit may take. Text
 * counts gzipped. Each limit leaves about 5 requests and 25 KiB over December 2026. When a feature is worth its size,
 * raise the limit in the pull request that adds it. `ms` caps the fastest of three first visits, until the page has
 * hydrated; see docs/docs/frontend/webv3-container.md for how it was chosen.
 */
const budgets = {
  home: { path: '/', requests: 40, kib: 495, ms: 1500 },
  contest: { path: `/contests/${contest.id}/leaderboard/1`, requests: 48, kib: 500, ms: 1500 },
  profile: { path: `/profile/${learner.id}/statistics/${new Date().getUTCFullYear()}`, requests: 40, kib: 495, ms: 1500 },
}
const weighed = new Set(['script', 'stylesheet', 'font', 'image'])
const compressible = /javascript|css|svg|json|text\//i

async function measure(browser, base, path, weigh) {
  const page = await browser.newPage()
  const requests = []
  page.on('request', request => requests.push(request))
  const failed = []
  page.on('requestfailed', request => new URL(request.url()).origin === base && failed.push(request.url()))
  // Avatars come from TADOKU_WEB_URL's host, which is production: they count as requests but are never sent.
  await page.route(url => url.origin !== base, route => route.abort())
  const started = performance.now()
  const answer = await page.goto(base + path)
  assert.equal(answer.status(), 200, `${path} answered ${answer.status()}`)
  assert.equal(answer.request().redirectedFrom(), null, `${path} redirected to ${answer.url()}`)
  // The fixture's announcement is server-rendered; its Dismiss button is enabled once the page has hydrated.
  await page.getByRole('button', { name: 'Dismiss announcement', disabled: false }).waitFor()
  const ms = Math.round(performance.now() - started)
  await page.waitForLoadState('networkidle')
  assert.deepEqual(failed, [], `${path} failed to load files from the container`)
  if (!weigh) {
    await page.close()
    return { ms }
  }

  // Every request counts, also one for a file the page loaded before; text is weighed as Node gzips its decoded body.
  let bytes = 0
  const downloads = []
  for (const request of requests) {
    const url = new URL(request.url())
    const own = url.origin === base
    const download = { url: own ? url.pathname + url.search : url.href, type: request.resourceType(), bytes: null }
    downloads.push(download)
    if (!own) continue
    const response = await request.response()
    assert(response && response.status() < 400, `${download.url} answered ${response?.status()}`)
    if (!weighed.has(download.type) || response.status() !== 200) continue
    const body = await response.body()
    download.bytes = compressible.test(response.headers()['content-type'] ?? '') ? gzipSync(body).length : body.length
    bytes += download.bytes
  }
  await page.close()
  downloads.sort((left, right) => (right.bytes ?? -1) - (left.bytes ?? -1))
  return { requests: requests.length, kib: Math.ceil(bytes / 1024), ms, downloads }
}

/** Measures every page before failing, so one run reports each page over its budget, and keeps page-budget.json. */
export async function checkPageBudgets(base, artifacts) {
  // Resolved here, so `smoke-webv3-image.mjs --help` works before frontend/node_modules is installed.
  const { chromium } = createRequire(new URL('../apps/webv3/package.json', import.meta.url))('@playwright/test')
  const browser = await chromium.launch()
  const pages = {}
  const over = []
  try {
    for (const [name, { path, ...budget }] of Object.entries(budgets)) {
      const page = await measure(browser, base, path, true)
      const visits = [page.ms, (await measure(browser, base, path, false)).ms, (await measure(browser, base, path, false)).ms]
      page.ms = Math.min(...visits)
      pages[name] = { path, budget, visits, ...page }
      console.log(`Page budget, ${name}: ${page.requests} of ${budget.requests} requests, ${page.kib} of ${budget.kib} KiB, ${page.ms} of ${budget.ms} ms`)
      if (page.requests > budget.requests) over.push(`${name} makes ${page.requests} requests, over its ${budget.requests}`)
      if (page.kib > budget.kib) over.push(`${name} downloads ${page.kib} KiB, over its ${budget.kib}`)
      if (page.ms > budget.ms) over.push(`${name} shows its content after ${page.ms} ms at best of three, over its ${budget.ms}`)
    }
  } finally {
    await writeFile(`${artifacts}/page-budget.json`, JSON.stringify(pages, null, 2))
    await browser.close()
  }
  if (over.length) {
    assert.fail(`Pages are over budget; page-budget.json in the webv3-container-journeys artifact lists every request, largest first:\n${over.join('\n')}`)
  }
}
