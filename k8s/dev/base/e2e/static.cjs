// Static checks of the development base that need neither Docker nor a cluster.
// Run: node k8s/dev/base/e2e/static.cjs
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const Y = require('../../../../frontend/node_modules/yaml')
const { checkConfiguration } = require('./configuration.cjs')
const { checkPolicies } = require('./policies.cjs')
const root = path.resolve(__dirname, '../../../..')

const evidence = fs.mkdtempSync(path.join(os.tmpdir(), 'tadoku-base-static-'))
try {
  const rendered = execFileSync('kubectl', ['kustomize', 'k8s/dev/base'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  const docs = Y.parseAllDocuments(rendered).map(d => d.toJSON())
  const harness = { root, report: {} }
  checkConfiguration(harness, docs)
  checkPolicies(harness, docs)
  execFileSync('node', ['k8s/dev/base/e2e/identity-session.cjs', evidence, '--validate-only'], { cwd: root, stdio: 'inherit' })
  console.log('development base static checks passed')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  fs.rmSync(evidence, { recursive: true, force: true })
}
