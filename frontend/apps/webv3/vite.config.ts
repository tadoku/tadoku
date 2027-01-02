import { url as inspectorUrl } from 'node:inspector'
import { resolve } from 'node:path'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig, type DevEnvironment, type Plugin } from 'vite'
import type { ModuleRunner } from 'vite/module-runner'
import { serverFunctionId } from './server-function-id.mjs'

const rejectUndecodablePath: Plugin = {
  name: 'webv3:reject-undecodable-path',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const target = req.url ?? '/'
      try {
        decodeURI(new URL(target[0] === '/' ? `http://localhost${target}` : target).pathname)
      } catch (error) {
        if (error instanceof URIError) {
          res.writeHead(400, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('Bad Request\n')
          return
        }
      }
      next()
    })
  },
}

// Nitro's `self` runner keeps its SSR module runners on this global, so after a config restart pages would keep
// running the modules loaded before it.
type NitroEnv = { runner: ModuleRunner; entryPath: string }
const runtime = globalThis as { __nitro_vite_envs__?: Record<string, NitroEnv | undefined> }
const previousEnvs = runtime.__nitro_vite_envs__
for (const name in previousEnvs) previousEnvs[name] = undefined

// Nitro listeners and Vite's native resolver retain the old module graphs across restarts.
// Once the new config loads, replace the CLI process. Never replace a program embedding Vite.
const restartVite: Plugin = {
  name: 'webv3:restart-vite',
  configureServer(server) {
    // A fresh CLI would reopen the browser, discard the CPU profile or disconnect the debugger.
    if (server.config.server.open || '__vite_profile_session' in globalThis || inspectorUrl()) return
    if (previousEnvs && process.argv[1]?.endsWith('/vite/bin/vite.js')) {
      process.execve?.(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)])
    }
  },
}

// Nitro builds the SSR service first and normally imports it on the first page request.
// Load that same entry before the Node server listens so cold imports cannot stall probes.
let ssrEntry: string
const preloadSSR: Plugin = {
  name: 'webv3:preload-ssr',
  apply: 'build',
  generateBundle(_, bundle) {
    if (this.environment.name !== 'ssr') return
    const entry = Object.values(bundle).find(file => file.type === 'chunk' && file.isEntry)
    if (!entry) this.error('Webv3 SSR entry missing')
    ssrEntry = resolve(this.environment.config.build.outDir, entry.fileName)
  },
  transform(code, id) {
    if (this.environment.name !== 'nitro' || !this.getModuleInfo(id)?.isEntry) return
    return `import ${JSON.stringify(ssrEntry)}\n${code}`
  },
}

type WarmupState = { closed: boolean; cancels: Set<() => void> }
const warmupStates = new WeakMap<DevEnvironment, WarmupState>()

async function awaitWarmup(environment: DevEnvironment, work: (isAborted: () => boolean) => Promise<unknown>, message: string) {
  const state = warmupStates.get(environment)
  if (state?.closed) throw new Error(message)
  let aborted = false
  let cancel: (() => void) | undefined
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      aborted = true
      reject(new Error(message))
    }
    state?.cancels.add(cancel)
  })
  const ready = Promise.allSettled([work(() => aborted)])
  try {
    await Promise.race([ready, cancelled])
  } finally {
    if (cancel) state?.cancels.delete(cancel)
  }
}

export default defineConfig({
  plugins: [
    restartVite,
    rejectUndecodablePath,
    tanstackStart({
      serverFns: {
        disableCsrfMiddlewareWarning: true,
        generateFunctionId: ({ filename, functionName }) => serverFunctionId(filename, functionName),
      },
    }),
    nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' }, traceDeps: ['jsdom', 'react'] }),
    preloadSSR,
    {
      name: 'webv3:wait-for-nitro',
      apply: 'serve',
      async configureServer(server) {
        const state: WarmupState = { closed: false, cancels: new Set() }
        warmupStates.set(server.environments.client, state)
        warmupStates.set(server.environments.ssr, state)

        // The self runner queues both environment registrations until its worker is ready.
        const nitroEnv = server.environments.nitro as DevEnvironment & { devServer: { waitForReady(): Promise<void> } }
        await nitroEnv.devServer.waitForReady()

        // Nitro starts importing both entries without waiting, then gives a request only 3.1s for them to load.
        // Join Vite's cached imports before listening. Leave import errors to Nitro's error page and HMR.
        const envs = Object.values(runtime.__nitro_vite_envs__ ?? {})
        await Promise.allSettled(envs.map(env => env?.runner.import(env.entryPath)))

        // Finish client dependency pre-bundling and static client transforms before Vite binds its port so a cold
        // browser load cannot stall behind the gateway's request timeout.
        const client = server.environments.client
        const listenClient = client.listen.bind(client)
        client.listen = async devServer => {
          await listenClient(devServer)
          await awaitWarmup(client, async isAborted => {
            const optimizer = client.depsOptimizer
            await optimizer?.scanProcessing
            await Promise.allSettled(Object.values(optimizer?.metadata.discovered ?? {}).map(dep => dep.processing))
            const seen = new Set<string>()
            const warm = async (url: string) => {
              if (isAborted() || seen.has(url) || optimizer?.isOptimizedDepUrl(url)) return
              seen.add(url)
              await client.warmupRequest(url)
              if (isAborted()) return
              const mod = await client.moduleGraph.getModuleByUrl(url)
              // CSS modules list watched source globs in importedModules; only recurse through JS/TS imports.
              if (!mod || mod.type !== 'js' || mod.file?.endsWith('.css')) return
              await Promise.all([...mod.importedModules].map(dep => warm(dep.url)))
            }
            await warm('/src/client.tsx')
          }, 'Vite closed during client warmup')
        }
      },
      async buildStart() {
        if (this.environment.name !== 'client') return
        // Wait for Vite's CSS plugin before loading the router. Every page also reads announcements.
        const runner = runtime.__nitro_vite_envs__?.ssr?.runner
        await awaitWarmup(
          this.environment as DevEnvironment,
          () => Promise.allSettled([runner?.import('/src/router.tsx'), runner?.import('/src/lib/content.server.ts')]),
          'Vite closed during router warmup',
        )
      },
      closeBundle() {
        // Otherwise a pending listen can bind the port after the server closes.
        const state = warmupStates.get(this.environment as DevEnvironment)
        if (!state || state.closed) return
        state.closed = true
        for (const cancel of state.cancels) cancel()
      },
    },
    react(),
    tailwindcss(),
  ],
  resolve: {
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
  },
  // Without these imports a cold dev server can discover dependencies during hydration or the first
  // admin edit and reload the page while an announcement is being saved.
  optimizeDeps: {
    // Server-only packages reached by Vite's static scanner through createServerFn handlers.
    exclude: ['jsdom', 'react-dom/server'],
    include: [
      '@tanstack/history',
      '@tanstack/router-core',
      '@tanstack/router-core/isServer',
      '@tanstack/router-core/ssr/client',
      '@tanstack/router-core/ssr/server',
      'h3-v2',
      'seroval',
    ],
  },
  ssr: {
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
    // Keep generated validators bundled with api-client's pinned Zod runtime.
    noExternal: ['@tanstack/query-core', '@tanstack/react-query', '@tanstack/react-router-ssr-query', '@tanstack/router-ssr-query-core', 'zod'],
  },
  server: {
    host: process.env.HOST || '0.0.0.0',
    port: process.env.PORT ? Number(process.env.PORT) : 5183,
    strictPort: true,
    allowedHosts: ['localhost', '.code.apps.lab', 'next.tadoku.lab', '.next.tadoku.lab'],
  },
})
