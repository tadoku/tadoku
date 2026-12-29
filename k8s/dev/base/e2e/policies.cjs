// Static policy checks of the rendered base, its gateway and flag policy, and the repository
// files those policies govern.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const Y = require('../../../../frontend/node_modules/yaml')

// Oathkeeper glob matching: literal outside <>, and inside <> ** spans anything, * stays within
// one host label or path segment, and {a,b} lists alternatives.
const escape = text => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')
const globToken = { '**': '.*', '*': '[^./]*', '{': '(?:', '}': ')', ',': '|' }
const globRegExp = url => new RegExp(`^${url.replace(/<([^>]*)>|[^<]+/g, (part, glob) => glob === undefined ? escape(part) : glob.replace(/\*\*|[*{},]|[^*{},]+/g, token => globToken[token] ?? escape(token)))}$`)

function gitGrep(root, args) {
  const result = spawnSync('git', ['grep', ...args], { cwd: root, encoding: 'utf8' })
  if (result.status > 1 || result.error) throw new Error(`git grep failed: ${result.stderr || result.error}`)
  return result.stdout.split('\n').filter(Boolean)
}

function checkPolicies({ root, report }, docs) {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8')
  const deployment = name => docs.find(d => d.kind === 'Deployment' && d.metadata.name === name)
  const envValue = (container, name) => container.env.find(e => e.name === name)?.value
  const wave = doc => Number(doc.metadata.annotations?.['argocd.argoproj.io/sync-wave'] ?? 0)

  const baseProcesses = ['tadoku-api', 'tadoku-worker'].map(name => deployment(name).spec.template.spec.containers[0])
  const branchProcesses = ['.dev/tadoku-api.yaml', '.dev/tadoku-worker.yaml'].map(file => Y.parse(read(file)).spec.containers[0])
  for (const [api, worker] of [baseProcesses, branchProcesses]) {
    if (['HOST', 'DATABASE'].some(key => !envValue(api, `API_POSTGRES_${key}`) || envValue(api, `API_POSTGRES_${key}`) !== envValue(worker, `WORKER_POSTGRES_${key}`))) throw new Error('The API and worker must use the same database: API_POSTGRES_HOST/DATABASE must equal WORKER_POSTGRES_HOST/DATABASE')
  }

  // tadoku-tenant's --help documents the setting; it sets nothing.
  const productionOverrides = gitGrep(root, ['-l', '--untracked', 'TENANT_PRODUCTION']).filter(file => !/^(\.dev|scripts\/dev|k8s\/dev)\/|_test\.go$|\.mdx?$|^services\/tadoku-api\/cmd\/tadoku-tenant\/main\.go$/.test(file))
  if (productionOverrides.length) throw new Error(`Only development deployments may set TENANT_PRODUCTION=false; found in ${productionOverrides.join(', ')}`)

  if (docs.some(d => ['HelmRelease', 'HelmChart'].includes(d.kind) || ['Deployment', 'StatefulSet', 'DaemonSet'].includes(d.kind) && d.spec.template.spec.containers.some(c => /(^|\/)(postgres|postgresql|spilo[\w-]*)[:@]/.test(c.image)))) throw new Error('Provision Postgres only through the Zalando postgresql resource: no Postgres server workloads or Helm releases')
  const values = []
  JSON.stringify(docs, (key, value) => { if (typeof value === 'string') values.push(value); return value })
  const postgres = docs.find(d => d.kind === 'postgresql' && d.metadata.name === 'tadoku-dev-db')
  if (values.some(value => /(^|[\s/@."'])tadoku\.app(?![\w-])|\btdk-prod-|planetscale|psdb\.cloud/i.test(value)) || /clone|standby|backup|wal/i.test(Object.keys(postgres.spec).join()) || docs.some(d => /^(Alertmanager|AlertmanagerConfig|Alert|Provider)$/.test(d.kind) || /notifications/.test(d.metadata.name) || Object.keys(d.metadata.annotations ?? {}).some(key => key.startsWith('notifications.argoproj.io/')))) throw new Error('The development base holds no production hosts, namespaces or credentials, external database backups or clones, or notification configuration')

  for (const [kind, name] of [['postgresql', 'tadoku-dev-db'], ['Namespace', 'tdk-dev-data'], ['Namespace', 'tdk-dev-keto']]) {
    const options = docs.find(d => d.kind === kind && d.metadata.name === name)?.metadata.annotations?.['argocd.argoproj.io/sync-options']?.split(',') ?? []
    if (!options.includes('Prune=false') || !options.includes('Delete=false')) throw new Error(`${kind} ${name} must keep argocd.argoproj.io/sync-options Prune=false,Delete=false so pruning or removing the Application keeps its data`)
  }

  const baseMigrateSpec = docs.find(d => d.kind === 'Job' && d.metadata.name === 'tadoku-api-migrate')?.spec.template.spec
  const baseInitNames = (baseMigrateSpec?.initContainers ?? []).map(c => c.name)
  const baseMigration = baseMigrateSpec?.initContainers?.find(c => c.name === 'migrate')
  const baseGrants = baseMigrateSpec?.containers?.find(c => c.name === 'grants')
  if (baseInitNames.indexOf('ownership') < 0 || baseInitNames.indexOf('ownership') >= baseInitNames.indexOf('migrate') || !baseGrants) throw new Error('Job tadoku-api-migrate must run ownership before migrate in initContainers and grants after migrate as the container')
  const migrationImage = baseMigration?.image
  if (!/@sha256:[0-9a-f]{64}$/.test(migrationImage) || deployment('tadoku-api').metadata.annotations?.['tadoku.app/migration-image'] !== migrationImage) throw new Error('The API Deployment annotation tadoku.app/migration-image must mirror the pinned migration image digest so a migration-only update triggers a full sync')
  const branchMigration = Y.parse(read('.dev/migrate.yaml')).spec.template.spec.initContainers.find(c => c.name === 'migrate')
  if ([baseMigration, branchMigration].some(c => c?.args?.join(' ') !== '-source file:///migrations up')) throw new Error('Base and branch migration tasks must only run migrations up, never down, force or drop')
  const applications = docs.filter(d => d.kind === 'Deployment' && /^tdk-dev-(tadoku-api|frontend-)/.test(d.metadata.namespace))
  for (const job of docs.filter(d => d.kind === 'Job')) {
    const deletePolicy = job.metadata.annotations?.['argocd.argoproj.io/hook-delete-policy']?.split(',') ?? []
    if (job.metadata.annotations?.['argocd.argoproj.io/hook'] !== 'Sync' || applications.some(app => wave(app) <= wave(job)) || !deletePolicy.includes('BeforeHookCreation') || deletePolicy.includes('HookFailed')) throw new Error(`Migration Job ${job.metadata.name} must be a Sync hook in a wave before the API and frontends, deleted only BeforeHookCreation or on success so a failed Job remains for diagnosis`)
  }

  for (const route of docs.filter(d => d.kind === 'HTTPRoute' && d.spec.hostnames.some(host => !host.endsWith('.svc.cluster.local')))) {
    if (route.spec.rules.some(rule => !rule.filters?.some(f => f.type === 'RequestHeaderModifier' && f.requestHeaderModifier.remove?.some(h => h.toLowerCase() === 'x-dev-branch')))) throw new Error(`Public HTTPRoute ${route.metadata.name} must remove client X-Dev-Branch headers so only a branch hostname selects a branch`)
    if (route.spec.rules.some(rule => !rule.filters?.some(f => f.type === 'RequestHeaderModifier' && f.requestHeaderModifier.remove?.some(h => h.toLowerCase() === 'x-client-authorization')))) throw new Error(`Public HTTPRoute ${route.metadata.name} must remove client X-Client-Authorization headers so only the OAuth protocol rule sets them`)
  }

  const rules = Y.parse(docs.find(d => d.kind === 'ConfigMap' && d.data?.['rules.yaml']).data['rules.yaml'])
  const contract = Y.parse(read('services/tadoku-api/spec/openapi.yaml'))
  for (const [route, item] of Object.entries(contract.paths)) for (const [method, operation] of Object.entries(item)) {
    if (!['get', 'put', 'post', 'delete', 'patch'].includes(method) || operation.security?.some(requirement => Object.keys(requirement).some(scheme => scheme.endsWith('oathkeeperCallbackAuth')))) continue
    const matching = host => rules.filter(rule => rule.match.methods.includes(method.toUpperCase()) && globRegExp(rule.match.url).test(`http://${host}/api/internal${route.replace(/\{[^}]+\}/g, 'x')}`))
    if (!matching('tadoku.lab').length) throw new Error(`${method.toUpperCase()} ${route} is unreachable from browsers until k8s/dev/base/oathkeeper/rules.yaml exposes it`)
    if (route.startsWith('/identity/') && [...matching('tadoku.lab'), ...matching('oathkeeper-proxy.tdk-dev-oathkeeper:4455')].some(rule => rule.authenticators.map(a => a.handler).join() !== 'anonymous')) throw new Error(`Identity gateway rules for ${route} must use only the anonymous authenticator so banned accounts reach session and logout`)
  }

  for (const rule of rules.filter(rule => rule.authenticators.some(a => a.handler === 'bearer_token') || /\/api\/v1\//.test(rule.match.url))) {
    if (rule.authenticators.map(a => a.handler).join() !== 'bearer_token' || !/\/api\/v1\/<\*\*>$/.test(rule.match.url) || rule.upstream.strip_path !== '/api') throw new Error(`OAuth rule ${rule.id} must serve only /api/v1 and authenticate only with bearer_token, so a cookie never reaches /api/v1 and an access token never reaches /api/internal`)
  }
  const audiences = new Set()
  for (const rule of rules.filter(rule => rule.id.startsWith('s2s:'))) {
    const [, target, caller] = rule.match.url.match(/\/token-exchange\/([^/]+)\/([^/]+)$/) ?? []
    const [authenticator, ...extraAuthenticators] = rule.authenticators
    const [mutator, ...extraMutators] = rule.mutators
    const claims = mutator?.handler === 'id_token' && JSON.parse(mutator.config.claims.replace(/{{[^}]*}}/g, 'x'))
    const account = docs.find(d => d.kind === 'ServiceAccount' && d.metadata.name === caller)
    const payload = rule.authorizer.handler === 'remote_json' && JSON.parse(rule.authorizer.config.payload.replace(/{{[^}]*}}/g, '"x"'))
    if (!target || !account || extraAuthenticators.length || authenticator.handler !== 'jwt' || authenticator.config.target_audience.join() !== caller || payload?.expected_subject !== `system:serviceaccount:${account.metadata.namespace}:${caller}` || extraMutators.length || claims.aud?.join() !== target) throw new Error(`Service token exchange rule ${rule.id} must be /token-exchange/<target>/<caller> accepting only the caller audience, require expected_subject to be the caller's service account and sign aud=[<target>]`)
    audiences.add(target)
  }
  for (const rule of rules.filter(rule => !rule.id.startsWith('s2s:'))) {
    if (rule.authenticators.some(a => a.handler === 'jwt' && (!a.config?.target_audience?.length || a.config.target_audience.some(audience => !audiences.has(audience))))) throw new Error(`Service target rule ${rule.id} must require an audience that an s2s: exchange rule signs`)
  }
  for (const rule of rules.filter(rule => /\/\/flipt\./.test(rule.upstream?.url))) {
    const authenticators = rule.authenticators.map(a => a.handler).join()
    if (authenticators !== 'jwt' && (authenticators !== 'cookie_session' || rule.authorizer.handler !== 'remote_json' || !rule.authorizer.config?.remote?.endsWith('/authz/internal/v1/proxy/admin-check'))) throw new Error(`Flipt rule ${rule.id} must either require a service token or authorize a session through the API admin-check callback`)
  }
  for (const line of gitGrep(root, ['-h', '--untracked', 'NewAuthTransport(', '--', '*.go', ':!*_test.go']).filter(line => !line.includes('func NewAuthTransport('))) {
    const target = line.match(/NewAuthTransport\([^,]+,\s*"([^"]+)"/)?.[1]
    if (!target || !rules.some(rule => rule.id.startsWith('s2s:') && rule.match.url.endsWith(`/token-exchange/${target}`))) throw new Error(`s2s.NewAuthTransport must name a literal <target>/<caller> with an s2s: exchange rule in k8s/dev/base/oathkeeper/rules.yaml: ${line.trim()}`)
  }

  const features = Y.parse(read('k8s/dev/base/flipt/features.yaml'))
  const grantsNobody = key => {
    const constraints = features.segments?.find(segment => segment.key === key)?.constraints ?? []
    return constraints.length > 0 && constraints.every(c => c.operator === 'isoneof' && (Array.isArray(c.value) ? c.value.length === 0 : c.value === '[]'))
  }
  for (const flag of features.flags ?? []) {
    if (flag.enabled !== false || flag.rules?.length || flag.rollouts?.some(r => r.threshold ? r.threshold.value !== false : r.segment.value !== false && !(r.segment.keys ?? [r.segment.key]).every(grantsNobody))) throw new Error(`Flipt flag ${flag.key} must stay disabled, with empty segment grants, in k8s/dev/base/flipt/features.yaml until its release is authorized`)
  }

  const sql = path.join(root, 'services/tadoku-api/sql')
  for (const file of fs.readdirSync(sql, { recursive: true }).filter(file => file.endsWith('.sql'))) {
    for (const statement of fs.readFileSync(path.join(sql, file), 'utf8').split(';')) {
      if (/\bowner_user_id\s*=/i.test(statement.match(/\bupdate\s+contests\b[\s\S]*?\bset\b([\s\S]*?)(\bwhere\b|$)/i)?.[1] ?? '')) throw new Error(`services/tadoku-api/sql/${file} changes a contest owner: only the development seed assigns fixture contest owners`)
    }
  }
  report.policies = { rules: rules.length, operations: Object.keys(contract.paths).length, flags: features.flags?.length ?? 0 }
}

module.exports = { checkPolicies }
