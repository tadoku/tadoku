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
    // A fresh CLI would reopen the browser or discard the running CPU profile.
    if (server.config.server.open || '__vite_profile_session' in globalThis) return
    if (previousEnvs && process.argv[1]?.endsWith('/vite/bin/vite.js')) {
      process.execve?.(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)])
    }
  },
}

// Transform the route tree before Vite accepts page requests. On a cold cache doing this
// alongside dependency optimization can exceed the dev gateway's timeout.
function warmRouter(): Plugin {
  let ssr: DevEnvironment
  let cancel: (() => void) | undefined
  return {
    name: 'webv3:warm-router',
    apply: 'serve',
    configEnvironment(name) {
      if (name === 'ssr') return { dev: { preTransformRequests: true } }
    },
    configureServer(server) {
      ssr = server.environments.ssr
    },
    buildStart() {
      const cancelled = new Promise<never>((_, reject) => {
        cancel = () => reject(new Error('Vite closed during router warmup'))
      })
      const ready = ssr.warmupRequest('/src/router.tsx').then(() => ssr.waitForRequestsIdle())
      return Promise.race([ready, cancelled])
    },
    closeBundle() {
      // Closing SSR stops idle detection. Client shutdown waits for buildStart to settle.
      if (this.environment === ssr) cancel?.()
    },
  }
}

export default defineConfig({
  plugins: [
    restartVite,
    warmRouter(),
    rejectUndecodablePath,
    tanstackStart({
      serverFns: {
        disableCsrfMiddlewareWarning: true,
        generateFunctionId: ({ filename, functionName }) => serverFunctionId(filename, functionName),
      },
    }),
    nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' }, traceDeps: ['jsdom', 'react'] }),
    {
      name: 'webv3:wait-for-nitro',
      async configureServer(server) {
        // The self runner queues both environment registrations until its worker is ready.
        const nitroEnv = server.environments.nitro as DevEnvironment & { devServer: { waitForReady(): Promise<void> } }
        await nitroEnv.devServer.waitForReady()

        // Nitro starts importing both entries without waiting, then gives a request only 3.1s for them to load.
        // Join Vite's cached imports before listening. Leave import errors to Nitro's error page and HMR.
        const envs = Object.values(runtime.__nitro_vite_envs__ ?? {})
        await Promise.allSettled(envs.map(env => env?.runner.import(env.entryPath)))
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
