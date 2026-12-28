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
    nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' }, traceDeps: ['jsdom', 'react'] }),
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
