const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const root = resolve(__dirname, '../../..')
const yaml = require(resolve(root, 'frontend/node_modules/yaml'))

const apiNamespace = 'tdk-dev-tadoku-api'
const prefix = 'webv3-gate-'
const selector = part => ({ 'tadoku.app/webv3-gate': part })

function template(name) {
  return yaml.parse(readFileSync(resolve(root, '.dev', name + '.yaml'), 'utf8')
    .replaceAll('${DEV_VAR_TENANT}', 'webv3-gate')
    .replaceAll('${DEV_VAR_DATABASE}', 'tadoku'))
}

function workload(part, image, source, owner, replicas) {
  const labels = selector(part)
  const name = prefix + part
  const pod = template('tadoku-' + part)
  const [container] = pod.spec.containers
  if (pod.spec.containers.length !== 1 || container.name !== 'tadoku-' + part ||
      !container.env.some(e => e.name === part.toUpperCase() + '_BRANCH' && e.value === 'webv3-gate')) {
    throw new Error('Unexpected development template for ' + part)
  }
  container.image = image
  pod.spec.securityContext = { fsGroup: 65532 }
  container.securityContext = {
    allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] }, runAsNonRoot: true,
    runAsUser: 65532, runAsGroup: 65532, seccompProfile: { type: 'RuntimeDefault' },
  }
  const annotations = { 'tadoku.app/revision': source, 'tadoku.app/gate-owner': owner }
  return {
    apiVersion: 'apps/v1', kind: 'Deployment',
    metadata: { name, namespace: apiNamespace, labels, annotations },
    spec: {
      replicas, revisionHistoryLimit: 1, strategy: { type: 'Recreate' },
      selector: { matchLabels: labels },
      template: { metadata: { labels, annotations }, spec: pod.spec },
    },
  }
}

function seed(image, source, owner) {
  const job = template('tenant')
  const pod = job.spec.template
  const [tenant] = pod.spec.containers
  if (job.metadata.namespace !== 'tdk-dev-data' || tenant.name !== 'tenant' || pod.spec.containers.length !== 1) {
    throw new Error('Unexpected development tenant Job')
  }
  const labels = selector('reset')
  job.metadata.name = prefix + 'reset-' + owner.replace('/', '-')
  job.metadata.annotations = { 'tadoku.app/revision': source, 'tadoku.app/gate-owner': owner }
  job.metadata.labels = labels
  Object.assign(pod.metadata.labels, labels)
  tenant.image = image
  tenant.command = ['/tadoku-tenant', 'reset-webv3-gate']
  tenant.env = tenant.env.filter(e => !['DEV_ROUTE', 'DEV_TENANT'].includes(e.name))
  tenant.env.push({ name: 'TENANT_PRODUCTION', value: 'false' })
  return job
}

const service = {
  apiVersion: 'v1', kind: 'Service',
  metadata: { name: prefix + 'api', namespace: apiNamespace, labels: selector('api') },
  spec: { selector: selector('api'), ports: [{ name: 'http', port: 80, targetPort: 'http' }] },
}

module.exports = { workload, service, seed, apiNamespace }
