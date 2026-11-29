FROM docker.io/node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build

WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.10.0 --activate
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY patches ./patches
RUN pnpm fetch
COPY apps/authv2 ./apps/authv2
COPY packages/paper-ui ./packages/paper-ui
COPY packages/api-client ./packages/api-client
COPY packages/lint ./packages/lint
RUN pnpm install --frozen-lockfile --offline --filter authv2...
ENV NODE_OPTIONS=--max-old-space-size=3072
RUN pnpm --filter paper-ui build && pnpm --filter authv2 build

FROM docker.io/node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS release
LABEL org.opencontainers.image.source="https://github.com/tadoku/tadoku"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 TADOKU_WEB_URL=https://tadoku.app TADOKU_API_URL=https://tadoku.app/api/internal
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/authv2/.output ./
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server/index.mjs"]
