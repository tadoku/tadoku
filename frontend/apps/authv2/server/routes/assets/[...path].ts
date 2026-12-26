import { defineHandler } from 'nitro'

// Nitro serves existing files before this route. Keep misses out of the page renderer.
export default defineHandler(() => new Response('Not Found\n', {
  status: 404,
  headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
}))
