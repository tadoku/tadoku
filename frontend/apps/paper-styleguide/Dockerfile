FROM docker.io/node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build

WORKDIR /app
RUN npm install -g pnpm@10.34.10 && pnpm config set store-dir .pnpm-store
COPY pnpm-lock.yaml .npmrc* ./
COPY patches ./patches
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline --ignore-scripts --workspace-root --filter paper-styleguide...
RUN pnpm --filter paper-ui build && pnpm --filter paper-styleguide build

FROM nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS release

COPY apps/paper-styleguide/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/paper-styleguide/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
