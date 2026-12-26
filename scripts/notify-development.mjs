// A notice requests a fresh lookup. Only the updater can select the digest.
import { createHmac } from 'node:crypto'

const key = process.env.DEVELOPMENT_NOTICE_KEY
const images = process.argv.slice(2)
if (!key || !images.length) process.exit(1)

for (const name of images) {
  const body = Math.floor(Date.now() / 1000) + ' ghcr.io/tadoku/tadoku/' + name + ':latest'
  try {
    const response = await fetch('http://image-updater-webhook.argocd.svc:8083/tadoku', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
      headers: { 'X-Notice-Signature': createHmac('sha256', key).update(body).digest('hex') },
      body,
    })
    console.log('Image Updater notice for', name, 'returned HTTP', response.status)
    if (!response.ok) process.exitCode = 1
  } catch {
    process.exitCode = 1
  }
}
