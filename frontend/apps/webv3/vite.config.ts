import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'
import { serverFunctionId } from './server-function-id.mjs'

export default defineConfig({
  plugins: [
    tanstackStart({
      serverFns: {
        disableCsrfMiddlewareWarning: true,
        generateFunctionId: ({ filename, functionName }) => serverFunctionId(filename, functionName),
      },
    }),
    nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' }, traceDeps: ['jsdom'] }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
  },
  // Vite's startup scan misses these four, so a cold dev server bundled them while serving its first page and
  // reloaded that page in the middle of hydration.
  optimizeDeps: {
    include: ['@tanstack/router-core', '@tanstack/router-core/isServer', '@tanstack/router-core/ssr/client', 'seroval'],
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
