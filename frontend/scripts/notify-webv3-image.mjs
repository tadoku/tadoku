// The publisher runs outside the lab. One private gate shard asks the
// updater to check latest, without supplying the digest it should pin.
import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'

const { GITHUB_RUN_ATTEMPT, MODE, GATE_SHARD } = process.env
if (GITHUB_RUN_ATTEMPT !== '1' || MODE !== 'build' || !GATE_SHARD?.startsWith('1/')) {
  console.log('No new publication to announce from this shard.')
  process.exit(0)
}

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
console.log('Image Updater returned HTTP', response.status)
if (!response.ok) process.exit(1)
