// The perf lab pod every lab suite starts from: PostgreSQL with queryclimb's 10x dataset, Valkey, a JWKS server for
// the run's signing key and Tadoku API containers at production limits, all native sidecars of one Job pod that
// start in that order. A suite adds its own sidecars and the main container that measures.
import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lab } from './lab.mjs'
import { labCredentials } from './tokens.mjs'

export const IMAGES = {
  postgres: 'postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328',
  valkey: 'valkey/valkey:9@sha256:1b0f8bddc9e92cfb06880738844dcfab84133c7b6a4825f5379cfcd7b8d53c70',
  k6: 'grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e',
  toxiproxy: 'ghcr.io/shopify/toxiproxy@sha256:9378ed52a28bc50edc1350f936f518f31fa95f0d15917d6eb40b8e376d1a214e',
}
const LAB = import.meta.dirname

export const resources = (cpu, memory, storage) => ({
  requests: { cpu, memory, 'ephemeral-storage': storage },
  limits: { cpu, memory, 'ephemeral-storage': storage },
})
// Production's CPU limit for the API container, in millicores.
export const apiCpu = 500
export const mount = (name, mountPath) => ({ name, mountPath })
export const labFile = name => readFileSync(join(LAB, name), 'utf8')

// Builds and pushes checkout's API image; returns its reference by digest.
export function pushApi(checkout) {
  const repository = `${lab.registry}/tadoku-perf/tadoku-api`
  const head = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim()
  const push = spawnSync('bazel', ['run', '//services/tadoku-api:branch_push', '--', '--repository', repository,
    '--tag', `perf-${head}`], { cwd: checkout, encoding: 'utf8' })
  if (push.status !== 0) throw new Error(`pushing ${repository} from ${checkout} failed:\n${push.stderr.slice(-2000)}`)
  const digest = push.stdout.match(/@(sha256:[0-9a-f]{64})\s*$/)?.[1]
  if (!digest) throw new Error(`could not read the pushed digest of ${repository}`)
  return `${repository}@${digest}`
}

const migrations = checkout => {
  const dir = join(checkout, 'services/tadoku-api/migrations')
  return new Map(readdirSync(dir).filter(f => f.endsWith('.up.sql')).sort()
    .map(f => [f, readFileSync(join(dir, f), 'utf8')]))
}

// The baseline's migrations build the dataset; the candidate's own migrations then run on its copy, qc_b, only.
function migrationScripts(root, baseline) {
  const base = migrations(baseline)
  const candidate = migrations(root)
  const changed = [...base].filter(([file, sql]) => candidate.get(file) !== sql).map(([file]) => file)
  if (changed.length) throw new Error(`the candidate lacks or changes baseline migrations (${changed.join(', ')}); ` +
    'rebase it onto the baseline')
  return {
    'base.sql': [...base.values()].join('\n;\n'),
    'extra.sql': ['select 1', ...[...candidate].filter(([file]) => !base.has(file)).map(([, sql]) => sql)].join('\n;\n'),
  }
}

const datasetScript = `set -eu
export PGHOST=127.0.0.1 PGPASSWORD=queryclimb
q() { psql -v ON_ERROR_STOP=1 -q "$@"; }
q -U postgres -c "create role tadoku_owner login password 'queryclimb'" -c "create role tadoku login password 'queryclimb'" \\
  -c "create database qc_template owner tadoku_owner"
for file in base seed lab; do echo "dataset: $file"; q -U tadoku_owner -d qc_template -f /lab/$file.sql; done
q -U postgres -c "create database qc_a template qc_template owner tadoku_owner strategy file_copy" \\
  -c "create database qc_b template qc_template owner tadoku_owner strategy file_copy"
q -U tadoku_owner -d qc_b -f /lab/extra.sql
# Flush the dataset now, so no checkpoint of it lands inside a measurement.
q -U postgres -c checkpoint
echo "dataset: ready"`

// Waits up to a bound for a file a container beside main writes, so a crashed one cannot hold the run to its deadline;
// the missing result then fails the run.
export const awaitFile = (file, seconds = 300) =>
  `for i in $(seq ${seconds}); do [ -f ${file} ] && break; sleep 1; done\n`

// api: { name, image, port, metricsPort, database: 'qc_a' or 'qc_b', valkeyUrl }. qc_b carries the candidate's
// own migrations.
function apiContainer({ name, image, port, metricsPort, database, valkeyUrl }) {
  const env = {
    API_PRODUCTION: 'true',
    API_SCORING_ENGINE_ENABLED: 'false',
    API_PORT: `${port}`,
    API_METRICS_PORT: `${metricsPort}`,
    API_JWKS: 'http://127.0.0.1:8080/jwks.json',
    API_OATHKEEPER_AUTHZ_TOKEN: 'perf-lab',
    API_IDENTITY_TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
    API_POSTGRES_HOST: '127.0.0.1',
    API_POSTGRES_DATABASE: database,
    API_POSTGRES_USER: 'tadoku',
    API_POSTGRES_PASSWORD: 'queryclimb',
    API_POSTGRES_SSLMODE: 'disable',
    API_VALKEY_URL: valkeyUrl,
  }
  return {
    name,
    image,
    restartPolicy: 'Always',
    env: Object.entries(env).map(([key, value]) => ({ name: key, value })),
    // Production limits for the API container.
    resources: resources(`${apiCpu}m`, '128Mi', '256Mi'),
    startupProbe: { httpGet: { path: '/readyz', port }, periodSeconds: 2, failureThreshold: 60 },
  }
}

// Returns { pod, files } for runInLab. sidecars start after Valkey and before the APIs; main is the measuring
// container, named main, which must write /results/done and then keep running until the driver deletes the Job, so
// the results stay readable. extraContainers run
// beside main and must exit by themselves.
export function labStack({ root, baselineRoot = root, apis, sidecars = [], main, extraContainers = [], files = {},
  volumes = [] }) {
  const { jwks, tokens } = labCredentials()
  const seed = execFileSync('bazel', ['run', '--ui_event_filters=-info,-stdout,-stderr', '--noshow_progress',
    '//tools/queryclimb', '--', 'seed-sql', '--scale', '10'], { cwd: baselineRoot, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 })

  const pod = {
    initContainers: [
      {
        name: 'postgres',
        image: IMAGES.postgres,
        restartPolicy: 'Always',
        // No timed checkpoint within a run's deadline; the dataset script checkpoints once before measuring.
        args: ['-c', 'listen_addresses=127.0.0.1', '-c', 'shared_preload_libraries=pg_stat_statements',
          '-c', 'track_io_timing=on',
          '-c', 'checkpoint_timeout=1h', '-c', 'max_wal_size=8GB'],
        env: [{ name: 'POSTGRES_PASSWORD', value: 'queryclimb' }, { name: 'PGDATA', value: '/data/pgdata' }],
        resources: resources('800m', '2Gi', '16Gi'),
        volumeMounts: [mount('data', '/data'), mount('shm', '/dev/shm')],
        startupProbe: { exec: { command: ['pg_isready', '-h', '127.0.0.1', '-U', 'postgres'] }, periodSeconds: 2,
          failureThreshold: 90 },
      },
      {
        name: 'valkey',
        image: IMAGES.valkey,
        restartPolicy: 'Always',
        args: ['--save', '', '--appendonly', 'no', '--bind', '127.0.0.1', '--slowlog-log-slower-than', '0',
          '--slowlog-max-len', '100000'],
        resources: resources('200m', '256Mi', '256Mi'),
        startupProbe: { exec: { command: ['valkey-cli', 'ping'] }, periodSeconds: 2, failureThreshold: 30 },
      },
      {
        name: 'jwks',
        image: IMAGES.k6,
        restartPolicy: 'Always',
        command: ['nc', '-lk', '-p', '8080', '-e', '/lab/serve-jwks.sh'],
        env: [{ name: 'JWKS_FILE', value: '/lab/jwks.json' }],
        resources: resources('50m', '32Mi', '64Mi'),
        volumeMounts: [mount('lab', '/lab')],
        startupProbe: { tcpSocket: { port: 8080 }, periodSeconds: 2, failureThreshold: 30 },
      },
      ...sidecars.map(sidecar => ({ restartPolicy: 'Always', ...sidecar })),
      {
        name: 'dataset',
        image: IMAGES.postgres,
        command: ['bash', '-c', datasetScript],
        resources: resources('200m', '256Mi', '256Mi'),
        volumeMounts: [mount('lab', '/lab')],
      },
      ...apis.map(apiContainer),
    ],
    containers: [{
      name: 'main',
      env: [{ name: 'LAB_CONFIG', value: '/lab/config.json' }, { name: 'LAB_TOKENS', value: '/lab/tokens.json' }],
      ...main,
      volumeMounts: [mount('lab', '/lab'), mount('results', '/results'), ...(main.volumeMounts ?? [])],
    }, ...extraContainers],
    volumes: [
      { name: 'data', emptyDir: { sizeLimit: '20Gi' } },
      { name: 'shm', emptyDir: { medium: 'Memory', sizeLimit: '256Mi' } },
      { name: 'results', emptyDir: { sizeLimit: '3Gi' } },
      ...volumes,
    ],
  }
  return {
    pod,
    files: {
      ...migrationScripts(root, baselineRoot),
      'seed.sql': seed,
      'lab.sql': labFile('lab.sql'),
      'serve-jwks.sh': labFile('serve-jwks.sh'),
      'jwks.json': JSON.stringify(jwks),
      'tokens.json': JSON.stringify(tokens),
      ...files,
    },
  }
}

// The main container's script around a k6 run: run it, compress the samples, signal the results and wait for the
// driver to copy them and delete the Job.
export const k6Main = (script, after = '') => ({
  image: IMAGES.k6,
  command: ['sh', '-c', `k6 run --quiet --out csv=/results/samples.csv --summary-export /results/summary.json \\
  /lab/${script} > /results/k6.log 2>&1; echo $? > /results/exit
gzip -1 /results/samples.csv
${after}touch /results/done
while :; do sleep 3600; done`],
})
