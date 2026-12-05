import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { components } from './gen/openapi.ts'
import { isTemplateName, registry, type RenderResponse } from './registry.ts'

type RenderRequest = components['schemas']['RenderRequest']
type ErrorBody = components['schemas']['Error']

const maxBodyBytes = 1024 * 1024

export function createServer() {
  return createHttpServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(`${req.method} ${req.url} failed`, err)
      if (!res.headersSent) send(res, 500, { error: 'render failed' })
    })
  })
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = req.url?.split('?')[0]
  if (req.method === 'GET' && path === '/healthz') {
    res.writeHead(200).end()
    return
  }
  if (req.method !== 'POST' || path !== '/render') {
    send(res, 404, { error: 'not found' })
    return
  }

  const body = await readBody(req)
  if (body === undefined) {
    send(res, 400, { error: 'request body is larger than 1 MiB' })
    return
  }
  const request = parseRenderRequest(body)
  if (typeof request === 'string') {
    send(res, 400, { error: request })
    return
  }

  const result = await registry[request.template].render(request.data)
  if (!result.ok) {
    send(res, 400, { error: `invalid data for ${request.template}: ${result.error}` })
    return
  }
  send(res, 200, result.email)
}

// Returns undefined when the body is over the limit. It still drains the rest, so the response can be sent.
async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= maxBodyBytes) chunks.push(chunk)
  }
  return size <= maxBodyBytes ? Buffer.concat(chunks).toString('utf8') : undefined
}

// Returns the request, or the reason it is invalid.
function parseRenderRequest(body: string): RenderRequest | string {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return 'request body is not valid JSON'
  }
  if (!isObject(value) || typeof value.template !== 'string') return 'template must be a string'
  const { data } = value
  if (!isObject(data) || !Object.values(data).every((v) => typeof v === 'string')) {
    return 'data must be an object of strings'
  }
  if (!isTemplateName(value.template)) return `unknown template ${value.template}`
  return { template: value.template, data: data as Record<string, string> }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function send(res: ServerResponse, status: number, body: RenderResponse | ErrorBody) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}
