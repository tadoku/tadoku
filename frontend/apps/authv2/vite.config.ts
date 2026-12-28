import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig, type Plugin } from 'vite'

// Nitro's dev middleware throws on a path that does not decode before server/plugins/malformed-path.ts can answer.
const rejectUndecodablePath: Plugin = {
  name: 'authv2:reject-undecodable-path',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const target = req.url ?? '/'
      try {
        // A target that starts with a slash is a path, also when it starts with two.
        decodeURI(new URL(target[0] === '/' ? `http://localhost${target}` : target).pathname)
        // Keep Nitro from parsing // as a host. URL parsing removes the dot segment before TanStack redirects.
        if (target.startsWith('//')) req.url = `/.${target}`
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

export default defineConfig({
  plugins: [
    rejectUndecodablePath,
    tanstackStart(),
    nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' }, traceDeps: ['react'] }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  // Vite otherwise discovers these imports while hydrating the first login page and reloads it.
  optimizeDeps: {
    include: ['@tanstack/router-core', '@tanstack/router-core/isServer', '@tanstack/router-core/ssr/client', 'seroval'],
  },
  ssr: {
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
  },
  server: {
    host: process.env.HOST || '0.0.0.0',
    port: process.env.PORT ? Number(process.env.PORT) : 5184,
    strictPort: true,
    allowedHosts: ['localhost', '.code.apps.lab', 'account.tadoku.lab', '.account.tadoku.lab'],
  },
})
