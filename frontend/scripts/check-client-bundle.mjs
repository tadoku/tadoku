// Fails when built browser assets name server configuration: TADOKU_API_URL or a *_SECRET or *_PASSWORD variable.
// Usage: node scripts/check-client-bundle.mjs <client asset directory>...
// CI runs it on the Webv3 and authv2 images' /app/public; tools/check on apps/{webv3,authv2}/.output/public.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dirs = process.argv.slice(2)
if (!dirs.length) {
  console.error('Usage: node scripts/check-client-bundle.mjs <client asset directory>...')
  process.exit(2)
}
const serverOnly = /\b(TADOKU_API_URL|[A-Z][A-Z0-9_]*_(SECRET|PASSWORD))\b/g
const leaks = dirs.flatMap(dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(m?js|html|json)$/.test(entry.name))
  .map(entry => join(entry.parentPath, entry.name))
  .flatMap(file => [...new Set(readFileSync(file, 'utf8').match(serverOnly))].map(name => `${file}: ${name}`)))
if (leaks.length) {
  console.error(`Browser assets name server configuration; keep it in *.server.ts modules:\n${leaks.join('\n')}`)
  process.exit(1)
}
console.log(`No server configuration in ${dirs.join(', ')}.`)
