/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  eslint: { ignoreDuringBuilds: true },
  reactStrictMode: true,
  swcMinify: true,
  serverRuntimeConfig: {
    apiEndpoint:
      process.env.NEXT_SERVER_API_ENDPOINT ??
      process.env.NEXT_PUBLIC_API_ENDPOINT ??
      'https://tadoku.app/api/internal',
  },
  publicRuntimeConfig: {
    homeUrl: process.env.NEXT_PUBLIC_HOME_URL ?? 'https://tadoku.app',
    adminUrl: process.env.NEXT_PUBLIC_ADMIN_URL ?? 'https://next.tadoku.app/admin',
    apiEndpoint:
      process.env.NEXT_PUBLIC_API_ENDPOINT ?? 'https://tadoku.app/api/internal',
  },
  transpilePackages: ['ui', 'api-client'],
  async rewrites() {
    // Webv3 serves its probe at /healthz; answer it here too.
    return [{ source: '/healthz', destination: '/api/health' }]
  },
  async redirects() {
    return [
      {
        source: '/contests',
        destination: '/contests/official',
        permanent: true,
      },
    ]
  },
}

module.exports = nextConfig
