// Keep every file on one tenant. Weights are median deciseconds per file
// from nine successful gate runs, including both browser projects.
import { readdirSync, readFileSync } from 'node:fs'

const weights = {
  "account.spec.ts": 93,
  "admin-announcements.spec.ts": 69,
  "admin-apps.spec.ts": 55,
  "admin-content-drafts.spec.ts": 163,
  "admin-content.spec.ts": 180,
  "admin-languages.spec.ts": 244,
  "admin-shell.spec.ts": 116,
  "admin-user-audit-tab.spec.ts": 33,
  "admin-user-audit.spec.ts": 100,
  "admin-user-contests.spec.ts": 38,
  "admin-user-sign-ins.spec.ts": 46,
  "admin-user-tabs.spec.ts": 59,
  "admin-users.spec.ts": 43,
  "admin-write-failures.spec.ts": 188,
  "announcements.spec.ts": 28,
  "avatar.spec.ts": 5,
  "chart-tooltips.spec.ts": 26,
  "client-errors.spec.ts": 44,
  "content.spec.ts": 254,
  "contest-activity.spec.ts": 88,
  "contest-admin.spec.ts": 68,
  "contest-profile.spec.ts": 91,
  "contest.spec.ts": 80,
  "contests-joined-official.spec.ts": 5,
  "contests.spec.ts": 73,
  "exports.spec.ts": 6,
  "favicon.spec.ts": 6,
  "finished-contest.spec.ts": 37,
  "fonts.spec.ts": 13,
  "home-history.spec.ts": 80,
  "home-values.spec.ts": 28,
  "home.spec.ts": 128,
  "indexing.spec.ts": 29,
  "leaderboard-filters.spec.ts": 88,
  "leaderboard.spec.ts": 92,
  "legacy-urls.spec.ts": 41,
  "logging-admin.spec.ts": 37,
  "logging-contests.spec.ts": 40,
  "logging-edit.spec.ts": 154,
  "logging-form.spec.ts": 103,
  "logging-nsfw.spec.ts": 32,
  "logging-session.spec.ts": 141,
  "logging.spec.ts": 123,
  "long-content.spec.ts": 117,
  "member-journey.spec.ts": 20,
  "mutation-freshness.spec.ts": 60,
  "navigation.spec.ts": 16,
  "outages.spec.ts": 242,
  "production-canary.spec.ts": 51,
  "production-write-check.spec.ts": 14,
  "profile-activity.spec.ts": 48,
  "profile.spec.ts": 75,
  "rank.spec.ts": 9,
  "release-journey.spec.ts": 105,
  "scoring-outcomes.spec.ts": 8,
  "server-function-input.spec.ts": 9,
  "ssr-formatting.spec.ts": 30,
  "stale-build.spec.ts": 17,
  "viewer-change.spec.ts": 126
}
const cases = JSON.parse(readFileSync(0, 'utf8'))
const slot = Number(process.argv[2])
const loads = Array(6).fill(0)
if (!Number.isInteger(slot) || slot < 1 || slot > loads.length) throw new Error('Expected a slot from 1 to 6')
const files = [...new Set(cases.map(([file]) => file))].sort()
const weight = file => weights[file] ?? 60
// Two processes share each checkout. Only the odd slot in each pair may
// launch Vite, which writes its dependency cache and generated routes there.
const e2e = new URL('../../../frontend/apps/webv3/e2e/', import.meta.url)
const vite = new Set(readdirSync(e2e).filter(file => file.endsWith('.spec.ts') &&
  readFileSync(new URL(file, e2e), 'utf8').includes('fault-server')))
const assigned = new Set()
for (const file of files.sort((a, b) => weight(b) - weight(a))) {
  const eligible = vite.has(file) ? [0, 2, 4] : [0, 1, 2, 3, 4, 5]
  const lightest = eligible.reduce((a, b) => loads[a] <= loads[b] ? a : b)
  if (lightest === slot - 1) assigned.add(file)
  loads[lightest] += weight(file)
}
if (!assigned.size) throw new Error('Empty gate slot ' + slot)
console.log(JSON.stringify(cases.filter(([file]) => assigned.has(file)), null, 2))
