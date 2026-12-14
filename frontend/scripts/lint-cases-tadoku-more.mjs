// More tadoku/* cases; lint-cases-tadoku-data.mjs is at the file size limit.
const write = 'import {createServerFn as serverFn} from "@tanstack/react-start"; export const save = serverFn({ method: "POST" }).handler(async () => 1)'
const forHost = 'import {urlsForHost} from "./urls.server"; const forHost = (host: string) => urlsForHost(host); export const urls ='

export const tadokuMoreCases = [
  ['apps/webv3/src/lib', 'admin-aliased-server-fn', write, 'tadoku/server-fn-middleware', 'admin-probe.ts'],
  ['apps/webv3/src/lib', 'exported-aliased-write', write, 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'literal-mutation-key', 'import type {QueryClient} from "@tanstack/react-query"; export const busy = (client: QueryClient) => client.isMutating({ mutationKey: ["log"] })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'module-urls-map-helper', `${forHost} ["localhost"].map(forHost)`, 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-helper-in-call', `${forHost} (hosts: string[]) => hosts.map(forHost)`, null],
  ['apps/paper-styleguide', 'raw-node-https-require', 'const { request } = require("node:https"); module.exports = request', 'tadoku/no-raw-api-call', 'client.cjs'],
  ['apps/paper-styleguide', 'require-path', 'const { join } = require("node:path"); module.exports = join', null, 'paths.cjs'],
  ['apps/webv3/src/lib', 'type-import-node-http', 'import type {IncomingMessage} from "node:http"; export const status = (m: IncomingMessage) => m.statusCode', null, 'status.server.ts'],
  ['apps/webv3/src/lib', 'inline-type-import-node-http', 'import {type IncomingMessage} from "node:http"; export const status = (m: IncomingMessage) => m.statusCode', null, 'status.server.ts'],
  ['apps/webv3/src/lib', 'mixed-type-import-node-http', 'import {type IncomingMessage, request} from "node:http"; export const send = (m: IncomingMessage) => request(String(m.url))', 'tadoku/no-raw-api-call', 'send.server.ts'],
]
