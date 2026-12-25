// The page budget of scripts/smoke-webv3-image.mjs: what a first visit to a page downloads from the image.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { contest, learner } from './smoke-webv3-fixture.mjs'

/**
 * Per page, the most requests and the most KiB of scripts, styles and fonts, text gzipped, a first visit may take. The
 * same image and fixture measure the same every time; each limit leaves about 5 requests and 25 KiB over December 2026.
 * When a feature is worth its size, raise the limit in the pull request that adds it.
 */
const budgets = {
  home: { path: '/', requests: 40, kib: 965 },
  contest: { path: `/contests/${contest.id}/leaderboard/1`, requests: 46, kib: 970 },
  profile: { path: `/profile/${learner.id}/statistics/2026`, requests: 40, kib: 965 },
}

const { chromium } = createRequire(new URL('../apps/webv3/package.json', import.meta.url))('@playwright/test')

/** Measures every page before failing, so one run reports each page over its budget, and keeps page-budget.json. */
export async function checkPageBudgets(base, artifacts) {
  const browser = await chromium.launch()
  const pages = {}
  try {
    for (const [name, { path, ...budget }] of Object.entries(budgets)) {
      const page = await browser.newPage()
      const urls = new Set()
      page.on('request', request => urls.add(request.url()))
      const answer = await page.goto(base + path, { waitUntil: 'networkidle' })
      assert.equal(answer.status(), 200, `The ${name} page answered ${answer.status()}`)
      await page.close()
      const assets = {}
      for (const url of [...urls].filter(url => /\.(js|css|woff2)$/.test(new URL(url).pathname))) {
        const body = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(5_000) })).arrayBuffer())
        // Fonts are compressed already.
        assets[new URL(url).pathname] = url.endsWith('.woff2') ? body.length : gzipSync(body).length
      }
      const bytes = Object.values(assets).reduce((total, size) => total + size, 0)
      pages[name] = { path, budget, requests: urls.size, kib: Math.ceil(bytes / 1024), assets }
    }
  } finally {
    await browser.close()
    await writeFile(`${artifacts}/page-budget.json`, JSON.stringify(pages, null, 2))
  }
  const over = Object.entries(pages).flatMap(([name, { budget, ...page }]) => Object.keys(budget)
    .filter(unit => page[unit] > budget[unit]).map(unit => `${name}: ${page[unit]} ${unit}, budget ${budget[unit]}`))
  for (const [name, { requests, kib }] of Object.entries(pages)) console.log(`Page budget, ${name}: ${requests} requests, ${kib} KiB`)
  assert.deepEqual(over, [], 'Pages download more than their budget; page-budget.json lists each asset')
}
