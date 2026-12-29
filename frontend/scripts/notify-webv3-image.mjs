// The publisher runs outside the lab. One private gate shard asks the
// updater to check latest, without supplying the digest it should pin.
// When a Tadoku merge lands as the updater pushes its commit, that push fails and only
// the updater's 2-minute poll retries it. Until main pins the candidate, ask again
// every 20 seconds, four notices at most.
import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'

const { GITHUB_RUN_ATTEMPT, MODE, GATE_SHARD, CANDIDATE, GH_TOKEN } = process.env
if (GITHUB_RUN_ATTEMPT !== '1' || MODE !== 'build' || !GATE_SHARD?.startsWith('1/')) {
  console.log('No new publication to announce from this shard.')
  process.exit(0)
}
if (!/^sha256:[0-9a-f]{64}$/.test(CANDIDATE ?? '')) throw new Error(`CANDIDATE is not a digest: ${CANDIDATE}`)

const key = readFileSync('/run/secrets/webv3-image-hook/ghcr')
if (!key.length) process.exit(1)
const body = JSON.stringify({
  action: 'published',
  package: {
    owner: { login: 'tadoku' },
    name: 'tadoku/frontend-webv3',
    package_type: 'container',
    package_version: { container_metadata: { tag: { name: 'latest' } } },
  },
})

async function notify() {
  const response = await fetch('http://image-updater-webhook.argocd.svc:8082/webhook?type=ghcr.io', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': 'package',
      'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', key).update(body).digest('hex'),
    },
    body,
  })
  return `HTTP ${response.status}`
}

// An unreadable main counts as not pinned: another notice costs the updater nothing.
async function pinned() {
  try {
    const response = await fetch(
      'https://api.github.com/repos/tadoku/tadoku/contents/k8s/dev/base/kustomization.yaml?ref=main',
      {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${GH_TOKEN}` },
      },
    )
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)
    return (await response.text()).includes(`digest: ${CANDIDATE}`)
  } catch (error) {
    console.log(`Could not read the digest main pins, so the notice goes out again: ${error}`)
    return false
  }
}

for (let notice = 1; notice <= 4; notice++) {
  console.log(new Date().toISOString(), `notice ${notice}: Image Updater returned`, await notify().catch(String))
  await setTimeout(20_000)
  if (await pinned()) {
    console.log(new Date().toISOString(), `main pins ${CANDIDATE}`)
    process.exit(0)
  }
}
console.log(`main does not pin ${CANDIDATE} after 4 notices. The updater still polls.`)
process.exit(1)
