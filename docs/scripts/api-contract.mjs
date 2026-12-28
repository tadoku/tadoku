import YAML from 'yaml';

export function parseContract(text) {
  return YAML.parse(text);
}

// Build-time views only: the merged Tadoku specification is the sole source.
// Restore old names/paths so existing documentation URLs remain stable.
export function sourceView(contract, sourceName) {
  const source = contract['x-tadoku-sources'][sourceName];
  if (!source) throw new Error(`Unknown contract source: ${sourceName}`);
  const restore = value => {
    if (Array.isArray(value)) return value.map(restore);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('x-tadoku-') && !k.startsWith('x-legacy-')).map(([key, item]) => {
      if (key === '$ref') return [key, item.replace(new RegExp(`^(#/components/[^/]+/)${sourceName}`), '$1')];
      if (key === 'security') return [key, item.map(entry => Object.fromEntries(Object.entries(entry).map(([name, scopes]) => [name.slice(sourceName.length), scopes])))];
      return [key, restore(item)];
    }));
  };
  const view = { openapi: contract.openapi, info: source.info, ...(source.externalDocs ? {externalDocs: source.externalDocs} : {}), servers: source.servers, ...(source.tags ? {tags: source.tags} : {}), paths: {}, components: {} };
  for (const [path, item] of Object.entries(contract.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (operation['x-tadoku-source'] !== sourceName) continue;
      const originalPath = operation['x-legacy-path'];
      const restored = restore(operation);
      restored.operationId = operation['x-legacy-operation-id'];
      const names = [...path.matchAll(/\{([^}]+)\}/g)].map(match => match[1]);
      const originalNames = [...originalPath.matchAll(/\{([^}]+)\}/g)].map(match => match[1]);
      for (const param of restored.parameters ?? []) {
        if (param.in === 'path') param.name = originalNames[names.indexOf(param.name)];
      }
      view.paths[originalPath] ??= {};
      view.paths[originalPath][method] = restored;
    }
  }
  const prefixes = Object.keys(contract['x-tadoku-sources']).sort((a, b) => b.length - a.length);
  for (const [kind, components] of Object.entries(contract.components)) {
    const entries = Object.entries(components).filter(([name]) => prefixes.find(prefix => name.startsWith(prefix)) === sourceName);
    if (entries.length) view.components[kind] = Object.fromEntries(entries.map(([name, value]) => [name.slice(sourceName.length), restore(value)]));
  }
  return view;
}

// Operations whose operationId does not start with their x-tadoku-source.
export function misnamedOperations(contract) {
  return Object.values(contract.paths).flatMap(item => Object.entries(item))
    .filter(([method, operation]) => httpMethods.has(method) && !operation.operationId.startsWith(operation['x-tadoku-source']))
    .map(([, operation]) => operation.operationId);
}

const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

// The public API v1 document as published: without Tadoku's own extensions or the tag list, which would generate tag
// pages the other references do not have, and with a table of every operation an OAuth access token can call and the
// scopes that admit it.
export function v1View(contract) {
  const strip = value => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !key.startsWith('x-tadoku-'))
      .map(([key, item]) => [key, strip(item)]));
  };
  const {tags: _tags, ...view} = strip(contract);
  const rows = Object.entries(contract.paths).flatMap(([path, item]) => Object.entries(item)
    .filter(([method]) => httpMethods.has(method))
    .map(([method, operation]) => {
      const alternatives = operation.security.map(requirement => requirement.tadokuOAuth);
      const admits = alternatives.some(scopes => scopes.length === 0)
        ? 'any access token'
        : alternatives.map(scopes => scopes.map(scope => `\`${scope}\``).join(' and ')).join(' or ');
      return `| \`${method.toUpperCase()} /api/v1${path}\` | ${operation.operationId} | ${admits} |`;
    }));
  view.info = {...view.info, description: [
    view.info.description.trim(),
    '## Operations and scopes',
    'Every operation needs an OAuth access token in the Authorization header. A token may call an operation when ' +
      'it holds the scopes of any one alternative the table joins with "or".',
    ['| Operation | ID | Scopes |', '| --- | --- | --- |', ...rows].join('\n'),
  ].join('\n\n')};
  return view;
}

// The documentation build publishes exactly these views, and the public API v1 reference when v1 is given.
export function publicViews(contract, v1) {
  const views = Object.entries(contract['x-tadoku-sources'])
    .filter(([, source]) => source.exposure === 'public')
    .map(([name, source]) => ({name, domain: source.domain, view: sourceView(contract, name)}));
  return v1 ? [...views, {name: 'v1', domain: 'v1', view: v1View(v1)}] : views;
}

// Request strings and arrays without maxLength or maxItems, named <Schema><path> or <operationId> <in><path>.
// Enums, UUIDs and dates need neither: their contract already admits only a fixed or bounded set of values.
export function unboundedRequestFields(contract) {
  const resolve = ref => ref.slice(2).split('/').reduce((node, key) => node[key], contract);
  const found = new Set();
  const walk = (schema, name, seen) => {
    if (!schema) return;
    if (schema.$ref) {
      if (seen.has(schema.$ref)) return;
      seen = new Set(seen).add(schema.$ref);
      name = schema.$ref.split('/').pop();
      schema = resolve(schema.$ref);
    }
    for (const part of [...schema.allOf ?? [], ...schema.oneOf ?? [], ...schema.anyOf ?? []]) walk(part, name, seen);
    if (schema.type === 'string' && schema.maxLength === undefined && !schema.enum
      && !['uuid', 'date', 'date-time'].includes(schema.format)) found.add(name);
    if (schema.type === 'array') {
      if (schema.maxItems === undefined) found.add(name);
      walk(schema.items, `${name}[]`, seen);
    }
    for (const [key, property] of Object.entries(schema.properties ?? {})) walk(property, `${name}.${key}`, seen);
    if (typeof schema.additionalProperties === 'object') walk(schema.additionalProperties, `${name}.*`, seen);
  };
  for (const item of Object.values(contract.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!httpMethods.has(method)) continue;
      for (let parameter of [...item.parameters ?? [], ...operation.parameters ?? []]) {
        if (parameter.$ref) parameter = resolve(parameter.$ref);
        walk(parameter.schema, `${operation.operationId} ${parameter.in}.${parameter.name}`, new Set());
      }
      const body = operation.requestBody?.$ref ? resolve(operation.requestBody.$ref) : operation.requestBody;
      for (const media of Object.values(body?.content ?? {})) walk(media.schema, `${operation.operationId} body`, new Set());
    }
  }
  return [...found].sort();
}
