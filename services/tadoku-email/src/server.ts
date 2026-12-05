import { createServer as createHttpServer, type ServerResponse } from 'node:http'
import { registry } from './registry.ts'

type RenderRequest = { template: string; data: Record<string, string> }

export function createServer() {
  return createHttpServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200).end()
      return
    }
    if (req.method !== 'POST' || req.url !== '/render') {
      send(res, 404, { error: 'not found' })
      return
    }

    let body = ''
    for await (const chunk of req) body += chunk

    const request = parseRenderRequest(body)
    if (typeof request === 'string') {
      send(res, 400, { error: request })
      return
    }
    const template = Object.hasOwn(registry, request.template) ? registry[request.template] : undefined
    if (!template) {
      send(res, 400, { error: `unknown template ${request.template}` })
      return
    }

    try {
      send(res, 200, await template(request.data))
    } catch (err) {
      console.error(`render ${request.template} failed`, err)
      send(res, 500, { error: 'render failed' })
    }
  })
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
  return { template: value.template, data: data as Record<string, string> }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function send(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}
