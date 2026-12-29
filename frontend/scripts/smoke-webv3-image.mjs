import assert from 'node:assert/strict'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { get } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { serverFunctionId } from '../apps/webv3/server-function-id.mjs'
import { checkPageBudgets } from './smoke-webv3-budget.mjs'
import { apiPort, checkLanguageShapes, checkLogRates, checkStall, contest, fixture, fixtureOptions, learner, requestIds, writes } from './smoke-webv3-fixture.mjs'

const usage = `Usage: node scripts/smoke-webv3-image.mjs <image>

Runs a Webv3 image against a synthetic GET-only API and retains a browser report, container log and result under
PLAYWRIGHT_OUTPUT_DIR (default /tmp/tadoku-webv3-image). It proves container behavior only, not the real API,
authentication, DNS, ingress or deployment. It needs Docker on Linux and Node 22, and removes only its own containers.
CI runs runtime, browsers and array on separate runners for ready PRs. Set WEBV3_IMAGE_CHECK to one of these
to reproduce a single job, or leave it unset for the complete check. From frontend/:

  docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:check .
  pnpm --filter webv3 exec playwright install --with-deps chromium webkit
  PLAYWRIGHT_OUTPUT_DIR=/tmp/webv3-evidence node scripts/smoke-webv3-image.mjs webv3:check`
const image = process.argv[2]
if (!image || image === '--help') {
  console[image ? 'log' : 'error'](usage)
  process.exit(image ? 0 : 2)
}
const artifacts = resolve(process.env.PLAYWRIGHT_OUTPUT_DIR || '/tmp/tadoku-webv3-image')
await mkdir(artifacts, { recursive: true })
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const run = promisify(execFile)
async function waitForHealth(base) {
  let last = 'no answer'
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2_000) })
      if (response.ok) return
      last = `status ${response.status}`
    } catch (error) {
      last = error.cause?.code ?? error.message
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.fail(`Standalone container did not become healthy; the last check got ${last}`)
}

async function checkRuntimeLinks(base, cases) {
  return Promise.all([...cases, ...cases].map(async ([host, origin]) => {
    const response = await new Promise((resolve, reject) => {
      const request = get(`${base}/pages/manual`, {
        headers: { Host: host, 'X-Forwarded-Host': 'attacker.invalid', 'X-Dev-Branch': 'attacker' },
        timeout: 15_000,
      }, response => {
        let html = ''
        response.setEncoding('utf8')
        response.on('data', chunk => { html += chunk })
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, html }))
        response.on('error', reject)
      })
      request.on('timeout', () => request.destroy(new Error(`Guide SSR timed out for ${host}`)))
      request.on('error', reject)
    })
    assert.equal(response.status, 200, `Guide SSR failed for ${host}`)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert(response.headers.vary.toLowerCase().includes('cookie'))
    const auth = origin.includes('.preview.tadoku.app')
      ? origin.replace('.preview.tadoku.app', '.account.preview.tadoku.app')
      : origin === 'https://tadoku.app' || origin === 'https://tadoku.lab'
        ? origin.replace('https://', 'https://account.')
        : origin.replace('.tadoku.lab', '.account.tadoku.lab')
    const login = `${auth}/login?return_to=${encodeURIComponent(`https://${host}/pages/manual`)}`
    const html = response.html
    assert(!html.includes('host.docker.internal'), `A page on ${host} sent TADOKU_API_URL to the browser`)
    assert(html.includes(`href="${login}"`), `Wrong login return for ${host}`)
    await writeFile(`${artifacts}/links-${host}.html`, html)
    const register = `${auth}/register?return_to=${encodeURIComponent(`https://${host}/pages/manual`)}`
    assert(html.includes(`href="${register}"`), `Wrong sign-up return for ${host}`)
    assert(html.includes(`href="/pages/manual"`), `Wrong guide link for ${host}`)
    for (const [, href] of html.matchAll(/href="(https:\/\/[^" ]+)"/g)) {
      const url = new URL(href)
      // The footer credit links the Paper styleguide, one fixed site that no request's host decides.
      if (url.origin === 'https://ui.tadoku.app') continue
      if (/(^|\.)tadoku\.(app|lab)$/.test(url.hostname)) {
        assert([origin, auth].includes(url.origin), `Cross-request product URL leaked on ${host}`)
      }
    }
    return { host, origin, outcome: 'passed' }
  }))
}

let container
let developmentContainer
const runtimeLinks = []
const mutationProtection = []
const part = process.env.WEBV3_IMAGE_CHECK ?? 'all'

async function checkRuntime(base) {
  assert.deepEqual(JSON.parse(docker('exec', container, 'node', '-e',
    'console.log(JSON.stringify([process.getuid(), process.getgid()]))')), [1000, 1000])
  for (const path of ['/pages/%FF', '/pages/%E0%A4', '/pages/%']) {
    const answer = await fetch(base + path, { signal: AbortSignal.timeout(5_000) }).catch(() => assert.fail(`${path} hung`))
    assert([400, 404].includes(answer.status), `${path} answered ${answer.status}`)
  }
  const bootLog = execFileSync('sh', ['-c', `docker logs ${container} 2>&1`], { encoding: 'utf8' })
  assert(!bootLog.includes('uncaughtException'), 'A malformed path threw')
  assert.equal(bootLog.match(/"event":"startup"/g)?.length, 1, 'Boot wrote no single startup line')
  runtimeLinks.push(...await checkRuntimeLinks(base, [
    ['next.tadoku.app', 'https://tadoku.app'],
    ['alice.next.preview.tadoku.app', 'https://alice.preview.tadoku.app'],
    ['bob.next.preview.tadoku.app', 'https://bob.preview.tadoku.app'],
  ]))

  developmentContainer = docker('run', '-d', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--label', 'tadoku.check=webv3-runtime-links', '-p', '127.0.0.1::3000',
    '-e', 'TADOKU_WEB_URL=https://tadoku.lab', '-e', 'TADOKU_API_URL=https://tadoku.lab/api/internal', image)
  const developmentInfo = JSON.parse(docker('inspect', developmentContainer))[0]
  const developmentBase = `http://127.0.0.1:${developmentInfo.NetworkSettings.Ports['3000/tcp'][0].HostPort}`
  await waitForHealth(developmentBase)
  runtimeLinks.push(...await checkRuntimeLinks(developmentBase, [
    ['next.tadoku.lab', 'https://tadoku.lab'],
    ['alice.next.tadoku.lab', 'https://alice.tadoku.lab'],
    ['bob.next.tadoku.lab', 'https://bob.tadoku.lab'],
  ]))
  // A directory is not a CA file, so it must stop the container as a bad URL does.
  for (const [name, value] of [['TADOKU_API_URL', 'ftp://tadoku.app'], ['NODE_EXTRA_CA_CERTS', '/app']]) {
    const misconfigured = docker('run', '-d', '--label', 'tadoku.check=webv3-config', '-e', `${name}=${value}`, image)
    try {
      const exit = await run('docker', ['wait', misconfigured], { timeout: 15_000 })
        .catch(() => assert.fail(`A bad ${name} did not stop the container`))
      assert.notEqual(exit.stdout.trim(), '0', `A bad ${name} exited successfully`)
      const logs = await run('docker', ['logs', misconfigured])
      assert.match(logs.stdout + logs.stderr, new RegExp(`cannot start: .*${name}`), 'The startup error does not name the variable')
    } finally {
      docker('rm', '-f', misconfigured)
    }
  }
  // A page still waiting on the API past srvx's default 5-second shutdown timeout finishes during docker stop.
  const draining = docker('run', '-d', '--label', 'tadoku.check=webv3-drain', '--add-host', 'host.docker.internal:host-gateway',
    '-p', '127.0.0.1::3000', '-e', `TADOKU_API_URL=http://host.docker.internal:${apiPort}`, image)
  try {
    const drainBase = `http://127.0.0.1:${JSON.parse(docker('inspect', draining))[0].NetworkSettings.Ports['3000/tcp'][0].HostPort}`
    await waitForHealth(drainBase)
    fixtureOptions.delayMs = 6_500
    const page = fetch(drainBase, { signal: AbortSignal.timeout(20_000) })
      .then(async response => [response.status, await response.text()], () => [])
    await new Promise(resolve => setTimeout(resolve, 1_000))
    await run('docker', ['stop', '-t', '20', draining])
    const [status, drainedHtml] = await page
    assert.equal(status, 200, 'docker stop dropped an in-flight page request')
    assert(drainedHtml.includes(contest.title), 'The drained page lost its API data')
  } finally {
    fixtureOptions.delayMs = 0
    docker('rm', '-f', draining)
  }
  // Upstream calls carry the request's ID, so webv3's failure lines and Tadoku API's lines join on correlation_id.
  // An unsafe ingress ID is replaced, never forwarded.
  for (const ingress of ['smoke-forwarded', 'not safe!']) {
    requestIds.length = 0
    fixtureOptions.status = 500
    try {
      await fetch(base, { headers: { 'X-Request-ID': ingress }, signal: AbortSignal.timeout(15_000) })
    } finally {
      fixtureOptions.status = 0
    }
    const [id] = requestIds
    assert(typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) && requestIds.every(each => each === id), `Upstream calls carried ${requestIds}`)
    assert.equal(id === ingress, ingress === 'smoke-forwarded', `Ingress ID ${ingress} was forwarded as ${id}`)
    const lines = docker('logs', container).split('\n').filter(line => line.includes(`"correlation_id":"${id}"`))
    assert(lines.some(line => JSON.parse(line).event === 'upstream_failure'), `No failure line carries ${id}`)
  }
  // One read slower than slow_upstream's 1 second makes a page slower than slow_request's 2: one line of each, with
  // the page's path but not its query. The same page answered quickly writes neither.
  const year = new Date().getUTCFullYear()
  const statistics = `/profile/${learner.id}/statistics/${year}`
  for (const [id, delayMs] of [['smoke-slow', 2_500], ['smoke-fast', 0]]) {
    Object.assign(fixtureOptions, { delayMs, delayPath: `/immersion/users/${learner.id}/summary` })
    try {
      const page = await fetch(`${base}${statistics}?smoke-secret=1`, {
        headers: { 'X-Request-ID': id }, signal: AbortSignal.timeout(15_000),
      })
      assert.equal(page.status, 200, `${id} answered ${page.status}`)
      await page.text()
    } finally {
      Object.assign(fixtureOptions, { delayMs: 0, delayPath: '/' })
    }
  }
  const timingLines = docker('logs', container).split('\n')
    .filter(line => /"correlation_id":"smoke-(slow|fast)"/.test(line)).map(line => JSON.parse(line))
  const slowLines = timingLines.filter(record => record.correlation_id === 'smoke-slow')
  assert.deepEqual(slowLines.map(({ level, event, operation, status }) => ({ level, event, operation, status })), [
    { level: 'WARN', event: 'slow_upstream', operation: 'immersionProfileFetchSummary', status: 200 },
    { level: 'WARN', event: 'slow_request', operation: undefined, status: 200 },
  ], `A delayed read logged ${JSON.stringify(slowLines)}`)
  const [slowRead, slowPage] = slowLines
  assert(slowRead.latency > 2_000_000_000 && slowPage.latency > slowRead.latency, 'Slow lines lost their latency')
  assert.equal(slowPage.path, statistics)
  assert.equal(slowPage.handler, 'router')
  assert(!JSON.stringify(slowLines).includes('smoke-secret'), 'A slow line logged the query')
  assert.deepEqual(timingLines.filter(record => record.correlation_id === 'smoke-fast'), [], 'A fast page logged a line')
  const refused = await fetch(`${base}/logout`, { method: 'POST', headers: { Origin: 'https://evil.tadoku.app', 'Sec-Fetch-Site': 'same-site' }, redirect: 'manual' })
  assert.equal(refused.status, 403)
  // The synthetic API has no identity routes, so a session cookie meets an unavailable identity service.
  const outage = await fetch(`${base}/pages/manual`, { headers: { Cookie: 'tadoku_session=fixture' }, signal: AbortSignal.timeout(15_000) })
  const outageHtml = await outage.text()
  assert.equal(outage.status, 200)
  assert(outageHtml.includes('Account service unavailable'), 'Identity outage did not render the unavailable account state')
  assert(!outageHtml.includes('>Log in<'), 'Identity outage rendered a guest')
  // vite.config.ts derives every server function's ID from its file and variable, so the built createKeyedLog is found
  // without reading the bundle. A wrong ID answers something other than 403 and fails below.
  const createPath = `/_serverFn/${serverFunctionId('src/lib/logs.ts', 'createKeyedLog')}`
  for (const headers of [{ Origin: 'https://evil.tadoku.app', 'Sec-Fetch-Site': 'same-site' }, {}]) {
    const response = await fetch(base + createPath, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({}), redirect: 'manual',
    })
    assert.equal(response.status, 403, `Built createKeyedLog at ${createPath} did not reject an unsafe request`)
    mutationProtection.push({ path: createPath, origin: headers.Origin || 'absent', status: response.status })
  }
  // A tab from an earlier release calls a server function this build doesn't have: 409, never a 5xx or an SSR error.
  const outdated = await fetch(`${base}/_serverFn/${'f'.repeat(64)}`, {
    headers: { 'x-tsr-serverFn': 'true', 'X-Request-ID': 'smoke-outdated-build' },
  })
  assert.equal(outdated.status, 409, 'An unknown server function did not answer 409')
  assert.equal(outdated.headers.get('X-Tadoku-Outdated-Build'), 'true', 'An unknown server function lost its marker')
  assert(!docker('logs', container).includes('"correlation_id":"smoke-outdated-build"'), 'An unknown server function was logged')
  const html = await (await fetch(base, { signal: AbortSignal.timeout(15_000) })).text()
  assert(html.includes(contest.title), 'Runtime API override or SSR failed')
  assert(html.includes('https://account.tadoku.app/login'), 'Production account links missing')
  await checkLanguageShapes(base)
  await checkLogRates(base)
  await checkStall(base, container)
  const assets = [...html.matchAll(/(?:src|href)="([^" ]+\.(?:js|css)(?:\?[^" ]*)?)"/g)]
  assert(assets.length > 0, 'SSR has no built assets')
  for (const [, asset] of assets) assert((await fetch(new URL(asset, base), { signal: AbortSignal.timeout(5_000) })).ok, `Asset missing: ${asset}`)
  await checkPageBudgets(base, artifacts)
}

async function checkBrowsers(base) {
  const runPlaywright = (extraArgs, outputDir) => new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['--filter', 'webv3', 'test:e2e', '--workers=4', '--fully-parallel', ...extraArgs], {
      stdio: 'inherit', env: { ...process.env, WEBV3_BASE_URL: base,
        TADOKU_API_URL: `http://127.0.0.1:${apiPort}`, WEBV3_WEB_URL: 'https://tadoku.app', PLAYWRIGHT_OUTPUT_DIR: outputDir },
    })
    child.once('error', reject)
    child.once('exit', resolve)
  })
  if (part !== 'array') assert.equal(await runPlaywright([], artifacts), 0, 'Browser journeys failed')
  if (part === 'array' || (part === 'all' && fixtureOptions.languageFixture !== 'array')) {
    const prevFixture = fixtureOptions.languageFixture
    fixtureOptions.languageFixture = 'array'
    try {
      const arrayExit = await runPlaywright(
        ['e2e/home.spec.ts', 'e2e/contests.spec.ts', 'e2e/leaderboard.spec.ts', 'e2e/navigation.spec.ts'],
        `${artifacts}/array`,
      )
      assert.equal(arrayExit, 0, 'Array language allow-list browser journeys failed')
    } finally {
      fixtureOptions.languageFixture = prevFixture
    }
  }
  if (part === 'array') return
  // client-errors.spec.ts threw in the page and posted reports the endpoint must refuse.
  const containerLog = docker('logs', container)
  const clientErrors = containerLog.split('\n').filter(line => line.includes('"event":"client_error"')).map(line => JSON.parse(line))
  assert(clientErrors.some(record => record.error_type === 'error' && record.error === 'e2e client error' && record.path === '/'),
    'A browser error was not logged as client_error')
  assert(!clientErrors.some(record => record.error === 'e2e rejected report'), 'A refused report was logged')
  assert(!containerLog.includes('e2e-secret'), 'A page query reached the log')
  const redacted = clientErrors.filter(record => record.error?.startsWith('e2e redaction'))
  assert(redacted.length > 0, 'The redaction report was not logged')
  for (const record of redacted) {
    const text = `${record.error}\n${record.stack}`
    for (const secret of ['SECRET', 'token=', 'alice@example.com']) assert(!text.includes(secret), `${secret} reached the log: ${text}`)
    for (const frame of ['index-abc.js:12:34', 'index-abc.js:56:78', 'index-abc.js:9:10']) assert(text.includes(frame), `Lost ${frame}: ${text}`)
  }
}

async function checkOutage(base) {
  const newLog = await fetch(`${base}/logs/new`)
  assert.equal(newLog.status, 200)
  assert((await newLog.text()).includes('Sign in to log activity'), 'Anonymous native logging prompt missing')
  await new Promise(resolve => fixture.close(resolve))
  const health = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2_000) })
  assert.equal(health.status, 200, 'API outage broke health')
  assert.equal(await health.text(), 'ok\n')
  // Without the API, a contest page's main read fails: 503, the error page, one record per failed read and one for the page.
  const apiOutage = await fetch(`${base}/contests/${contest.id}/leaderboard/1`, { headers: { 'X-Request-ID': 'smoke-outage' } })
  assert.equal(apiOutage.status, 503, 'An API outage did not answer 503')
  assert((await apiOutage.text()).includes('This page couldn’t load'), 'An API outage did not render the error page')
  const records = docker('logs', container).split('\n').filter(line => line.includes('"correlation_id":"smoke-outage"')).map(line => JSON.parse(line))
  const failedReads = records.filter(record => record.event === 'upstream_failure').map(record => record.operation)
  assert(failedReads.length > 0, 'An API outage logged no failed read')
  assert.equal(new Set(failedReads).size, failedReads.length, 'An API outage logged a failed read twice')
  assert.deepEqual(records.filter(record => record.event === 'ssr_error').map(record => record.status), [503], 'An API outage did not log exactly one page failure')
  // A logout the API cannot confirm renders its error page in the app shell.
  const logout = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual',
    headers: { Origin: base.replace('http:', 'https:'), Cookie: 'tadoku_session=fixture', Accept: 'text/html' } })
  const logoutHtml = await logout.text()
  assert.equal(logout.status, 503)
  assert(logoutHtml.includes('Log out is unavailable') && logoutHtml.includes('Skip to content'), 'Failed logout lost the app shell')
}

let outcome = 'failed'
try {
  assert(['all', 'runtime', 'browsers', 'array'].includes(part), 'Unknown Webv3 image check')
  container = docker('run', '-d', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--label', 'tadoku.check=webv3-image', '--add-host', 'host.docker.internal:host-gateway',
    '-p', '127.0.0.1::3000', '-e', `TADOKU_API_URL=http://host.docker.internal:${apiPort}`, image)
  const info = JSON.parse(docker('inspect', container))[0]
  const base = `http://127.0.0.1:${info.NetworkSettings.Ports['3000/tcp'][0].HostPort}`
  await waitForHealth(base)
  if (part === 'all' || part === 'runtime') await checkRuntime(base)
  if (part !== 'runtime') await checkBrowsers(base)
  if (part === 'all' || part === 'runtime') await checkOutage(base)
  assert.deepEqual(writes, [], 'Application attempted upstream writes')
  outcome = 'passed'
} finally {
  if (developmentContainer) {
    await writeFile(`${artifacts}/development-container.log`, docker('logs', developmentContainer))
    docker('rm', '-f', developmentContainer)
  }
  if (container) {
    await writeFile(`${artifacts}/container.log`, docker('logs', container))
    docker('rm', '-f', container)
  }
  fixture.close()
  await writeFile(`${artifacts}/result.json`, JSON.stringify({ outcome, part, image, nodeVersion: process.version,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    fixture: 'Synthetic local read-only contest and content API (null and array language lists); real API/auth/deployment unverified',
    command: `WEBV3_IMAGE_CHECK=${part} node scripts/smoke-webv3-image.mjs ${image}`, writes, runtimeLinks, mutationProtection }, null, 2))
}
