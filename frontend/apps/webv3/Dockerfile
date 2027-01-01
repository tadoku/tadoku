FROM docker.io/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build

WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY patches ./patches
RUN pnpm fetch
COPY apps/webv3 ./apps/webv3
COPY packages/paper-ui ./packages/paper-ui
COPY packages/api-client ./packages/api-client
COPY packages/lint ./packages/lint
RUN pnpm install --frozen-lockfile --offline --filter webv3...
ENV NODE_OPTIONS=--max-old-space-size=3072
# The commit the browser's error reports name; see docs/docs/frontend/webv3-server-logs.md.
ARG VITE_BUILD_ID=dev
RUN pnpm --filter paper-ui build:no-dts && pnpm --filter webv3 build

FROM docker.io/node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS release
LABEL org.opencontainers.image.source="https://github.com/tadoku/tadoku"
# srvx drains in-flight requests on SIGTERM for this many seconds; keep it above the 8-second upstream deadline.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 SERVER_SHUTDOWN_TIMEOUT=15 TADOKU_WEB_URL=https://tadoku.app TADOKU_API_URL=https://tadoku.app/api/internal
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/webv3/.output ./
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server/index.mjs"]
