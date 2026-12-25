// Generates the frontend Tadoku API client from the canonical contract. Run `pnpm --filter api-client generate`.

// @hey-api/openapi-ts declares Node 22.18 or later; refuse an older Node before it generates anything.
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 18)) throw new Error(`Generate the API client with Node 22.18 or later, not ${process.version}.`)

/** Go's RFC 3339 reader: two-digit fields, seconds below 60 and a `Z` or `±hh:mm` offset under 24 hours. */
const goTime = 'T(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|[+-](?:[01]\\d|2[0-3]):[0-5]\\d)$'

/**
 * Strings keep their format, length and pattern constraints, with the API's semantics where Zod's differ: lengths
 * count characters (code points), not UTF-16 units; UUIDs use GUID validation; `format: email` is a plain string,
 * because the API has checked the address and Zod's email format is stricter; `format: date-time` follows Go's RFC 3339
 * reader.
 */
const string = ctx => {
  const { $, chain, nodes, schema } = ctx
  const constant = nodes.const(ctx)
  if (constant) return constant
  chain.current = nodes.base(ctx)
  if (schema.format === 'uuid') chain.current = chain.current.attr('guid').call()
  else if (schema.format === 'date-time') chain.current = nodes.format(ctx).attr('regex').call($.regexp(goTime))
  else if (schema.format !== 'email') chain.current = nodes.format(ctx) ?? chain.current
  if (schema.minLength !== undefined || schema.maxLength !== undefined) {
    const characters = `^[\\s\\S]{${schema.minLength ?? 0},${schema.maxLength ?? ''}}$`
    chain.current = chain.current.attr('regex').call($.regexp(characters, 'u'))
  }
  chain.current = nodes.pattern(ctx) ?? chain.current
  return chain.current
}

/**
 * Objects the contract closes with `additionalProperties: false` reject unknown properties. One without properties is
 * already a record of `never`, which rejects every key and has no `strict`.
 */
const closedObject = ctx =>
  ctx.schema.additionalProperties?.type === 'never' && Object.keys(ctx.schema.properties ?? {}).length > 0
    ? ctx.nodes.base(ctx).attr('strict').call()
    : undefined

/** @type {import('@hey-api/openapi-ts').UserConfig} */
export default {
  input: '../../../services/tadoku-api/spec/openapi.yaml',
  // Overwrite in place: the default deletes src/generated first, and a running dev-cli Vite keeps the failed load.
  // ponytail: a file the generator stops writing stays behind; delete it by hand.
  output: { path: 'src/generated', clean: false },
  parser: {
    filters: {
      // Oathkeeper callbacks; browsers and frontend servers never call them.
      operations: {
        exclude: [
          'POST /authz/internal/v1/proxy/admin-check',
          'GET /identity/internal/v1/session',
          'GET /oauth/internal/v1/token',
        ],
      },
    },
  },
  plugins: [
    { name: '@hey-api/client-fetch', baseUrl: false },
    '@hey-api/typescript',
    {
      name: 'zod',
      compatibilityVersion: 4,
      // Go writes times in RFC 3339 with the time's own offset.
      dates: { offset: true },
      '~resolvers': { object: closedObject, string },
    },
    // The API validates requests; responses are validated before callers see them.
    { name: '@hey-api/sdk', validator: { request: false, response: 'zod' } },
  ],
}
