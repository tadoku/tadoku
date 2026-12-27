import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tanstackStart(), nitro({ serverDir: './server', preset: 'node-server', devServer: { runner: 'self' } }), react(), tailwindcss()],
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
