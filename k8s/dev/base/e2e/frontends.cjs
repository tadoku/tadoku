// Frontend image startup proof with external networking disabled: each native Nitro image must serve its
// development hosts and keep its API outage visible.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

// The base uses cores or millicores and binary memory units. Docker's k/m/g are binary too.
function dockerLimits(name, limits) {
  const cpu = /^(\d+(?:\.\d+)?)(m?)$/.exec(limits?.cpu)
  const memory = /^(\d+)([KMG])i$/.exec(limits?.memory)
  if (!cpu || Number(cpu[1]) === 0) throw new Error(`${name}: missing or unsupported CPU limit ${limits?.cpu}`)
  if (!memory || Number(memory[1]) === 0) throw new Error(`${name}: missing or unsupported memory limit ${limits?.memory}`)
  const cores = cpu[2] ? Number(cpu[1]) / 1000 : Number(cpu[1])
  return ['--cpus', String(cores), '--memory', memory[1] + memory[2].toLowerCase()]
}

function proveFrontends({ evidence, prefix, containers, report, run }, docs) {
  const frontends = docs.filter(d => d.kind === 'Deployment' && d.metadata.name.startsWith('frontend-'))
  if (!frontends.length) throw new Error('No frontend deployments to start')
  for (const deployment of frontends) {
    const spec = deployment.spec.template.spec
    const container = spec.containers[0]
    const limits = dockerLimits(deployment.metadata.name, container.resources?.limits)
    const image = deployment.metadata.name === 'frontend-authv2' && process.env.TADOKU_BASE_AUTHV2_IMAGE || container.image
    if (image !== container.image) report.unverified.push('authv2 uses a locally built image; publication and shared deployment are unverified')
    const cached = spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore', timeout: 30000 })
    if (cached.status !== 0) run('docker', ['pull', image])
    report.images[image] = JSON.parse(run('docker', ['image', 'inspect', image, '--format', '{{json .RepoDigests}}']))
    const name = `${prefix}-${deployment.metadata.name}`
    const volume = spec.volumes.find(v => v.name === 'ca')
    const mount = container.volumeMounts.find(m => m.name === volume.name)
    const config = docs.find(d => d.kind === 'ConfigMap' && d.metadata.namespace === deployment.metadata.namespace && d.metadata.name === volume.configMap.name)
    const dir = path.join(evidence, deployment.metadata.name)
    fs.mkdirSync(dir)
    for (const [file, content] of Object.entries(config.data)) fs.writeFileSync(path.join(dir, file), content)
    fs.chmodSync(path.join(dir, 'ca.crt'), 0o644)
    // No external network: this checks server/asset startup, not
    // login or API acceptance, and cannot accidentally contact production.
    const runtime = docs.find(d => d.kind === 'ConfigMap' && d.metadata.namespace === deployment.metadata.namespace && d.metadata.name === container.envFrom[0].configMapRef.name)
    run('docker', ['create', '--name', name, '--network', 'none', '--label', `tadoku.dev/test=${prefix}`, ...limits,
      ...Object.entries(runtime.data).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
      '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--volume', mount.mountPath, image, ...(container.command?.slice(1) || [])])
    containers.push(name)
    run('docker', ['cp', `${dir}/.`, `${name}:${mount.mountPath}`])
    run('docker', ['start', name])
    try {
      if (deployment.metadata.name === 'frontend-authv2') {
        run('docker', ['exec', name, 'node', '-e', String.raw`
          (async () => {
            if (process.getuid() !== 1000 || process.getgid() !== 1000) throw new Error('authv2 must run as its published non-root identity');
            if (!require('node:fs').readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8').includes('BEGIN CERTIFICATE')) throw new Error('Lab CA is not mounted');
            const base = 'http://127.0.0.1:3000';
            let health;
            for (let i = 0; i < 60; i++) {
              try { health = await fetch(base + '/healthz', {signal: AbortSignal.timeout(2000)}); if (health.ok) break; } catch {}
              await new Promise(resolve => setTimeout(resolve, 500));
            }
            if (!health?.ok) throw new Error('authv2 Nitro server did not become healthy');
            for (const [host, home] of [
              ['account.tadoku.lab', 'https://tadoku.lab'],
              ['proof-0123abcd.account.tadoku.lab', 'https://proof-0123abcd.next.tadoku.lab'],
            ]) {
              const response = await new Promise((resolve, reject) => {
                require('node:http').get(base + '/login', {headers: {Host: host}}, response => {
                  let html = '';
                  response.on('data', chunk => { html += chunk });
                  response.on('end', () => resolve({status: response.statusCode, html}));
                  response.on('error', reject);
                }).on('error', reject);
              });
              if (response.status !== 200 || !response.html.includes('We can’t reach your account right now') || !response.html.includes('href="/login"')) throw new Error('authv2 must offer a retry during API outage');
              if (!response.html.includes('href="' + home + '"')) throw new Error('authv2 home link for ' + host + ' must point to ' + home);
              const assets = [...response.html.matchAll(/(?:src|href)="([^" ]+\.(?:js|css)(?:\?[^" ]*)?)"/g)].map(m => m[1]);
              if (!assets.length) throw new Error('authv2 has no compiled assets');
              for (const asset of assets) if (!(await fetch(new URL(asset, base))).ok) throw new Error('Missing authv2 asset: ' + asset);
            }
            if (!(await fetch(base + '/healthz')).ok) throw new Error('API outage broke authv2 health');
            console.log(JSON.stringify({app: 'authv2', outage: 'visible', health: 200}));
          })().catch(error => { console.error(error); process.exit(1) });
        `])
      } else if (deployment.metadata.name === 'frontend-webv3') {
        run('docker', ['exec', name, 'node', '-e', String.raw`
          (async () => {
            if (process.getuid() !== 1000 || process.getgid() !== 1000) throw new Error('Webv3 image lost its non-root identity');
            if (!require('node:fs').readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8').includes('BEGIN CERTIFICATE')) throw new Error('Lab CA is not mounted');
            const base = 'http://127.0.0.1:3000';
            const readHtml = (path, host) => new Promise((resolve, reject) => {
              const request = require('node:http').get(base + path, {headers: {Host: host}, timeout: 15000}, response => {
                let html = '';
                response.setEncoding('utf8');
                response.on('data', chunk => { html += chunk });
                response.on('end', () => resolve({status: response.statusCode, html}));
                response.on('error', reject);
              });
              request.on('timeout', () => request.destroy(new Error('Webv3 SSR timed out for ' + host)));
              request.on('error', reject);
            });
            let health;
            for (let i = 0; i < 60; i++) {
              try { health = await fetch(base + '/healthz', {signal: AbortSignal.timeout(2000)}); if (health.ok) break; } catch {}
              await new Promise(resolve => setTimeout(resolve, 500));
            }
            if (!health?.ok || await health.text() !== 'ok\n') throw new Error('Native Nitro server did not become healthy');
            for (const [host, product] of [['tadoku.lab', 'tadoku.lab'], ['next.tadoku.lab', 'tadoku.lab'], ['proof-0123abcd.next.tadoku.lab', 'proof-0123abcd.tadoku.lab']]) {
              const response = await readHtml('/pages/manual', host);
              if (response.status !== 200) throw new Error('Webv3 SSR failed for ' + host);
              const html = response.html;
              // Guide links stay on Webv3; the canonical <link> is absolute by design. The account login proves Host still
              // selects the matching lab sibling.
              // Guests no longer get a header Log activity link, so the guide's SSR has no /logs/new after that parity change.
              const account = product === 'tadoku.lab' ? 'account.tadoku.lab' : product.replace('.tadoku.lab', '.account.tadoku.lab');
              const login = 'https://' + account + '/login?return_to=' + encodeURIComponent('https://' + host + '/pages/manual');
              if (!html.includes('<title>Guide · Tadoku</title>') || !html.includes('href="' + login + '"') || /href="https:\/\/tadoku\.app/.test(html)) throw new Error('Webv3 SSR development product links are incorrect for ' + host);
              if (!html.includes('href="/pages/manual"') || /<a\b[^>]*\bhref="https?:\/\/[^"]*\/pages\/manual"/.test(html)) throw new Error('Webv3 SSR guide link must stay on the Webv3 host for ' + host);
              const assets = [...html.matchAll(/(?:src|href)="([^" ]+\.(?:js|css)(?:\?[^" ]*)?)"/g)].map(m => m[1]);
              if (!assets.length) throw new Error('Webv3 SSR has no compiled assets');
              for (const asset of assets) if (!(await fetch(new URL(asset, base), {signal: AbortSignal.timeout(5000)})).ok) throw new Error('Missing compiled Webv3 asset: ' + asset);
              console.log(JSON.stringify({host, product, assets: assets.length}));
            }
            const outage = await readHtml('/', 'next.tadoku.lab');
            if (!outage.html.includes('The board could not be loaded')) throw new Error('API outage must remain visible on the homepage');
            // Homepage hero still offers same-host Log activity when the contest board is unavailable.
            if (!outage.html.includes('href="/logs/new"') || /href="https?:\/\/[^"]*\/logs\/new"/.test(outage.html)) throw new Error('Webv3 SSR activity link must stay on the Webv3 host for next.tadoku.lab');
            const after = await fetch(base + '/healthz', {signal: AbortSignal.timeout(2000)});
            if (after.status !== 200) throw new Error('API outage broke Webv3 health');
            console.log(JSON.stringify({api: process.env.TADOKU_API_URL, outage: 'visible', health: after.status}));
          })().catch(error => { console.error(error); process.exit(1) });
        `])
      } else throw new Error(`No startup proof for ${deployment.metadata.name}`)
    } finally { run('docker', ['logs', name]) }
    run('docker', ['rm', '-f', '-v', name])
    containers.pop()
  }
}

module.exports = { proveFrontends }
