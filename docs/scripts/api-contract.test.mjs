import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import YAML from 'yaml';
import {misnamedOperations, parseContract, publicViews, sourceView, unboundedRequestFields, v1View} from './api-contract.mjs';

const contractText = await readFile('../services/tadoku-api/spec/openapi.yaml', 'utf8');
const contract = parseContract(contractText);
const serverCodegen = parseContract(await readFile('../services/tadoku-api/spec/server-codegen.yaml', 'utf8'));
const v1Contract = parseContract(await readFile('../services/tadoku-api/spec/v1/openapi.yaml', 'utf8'));
const callbackServerCodegen = parseContract(await readFile('../services/tadoku-api/spec/callback-server-codegen.yaml', 'utf8'));
const unboundedAllowlist = (await readFile('../services/tadoku-api/spec/unbounded-request-fields.txt', 'utf8'))
  .split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));

test('bundled contract has unique YAML anchors', () => {
  const anchors = new Set();
  YAML.visit(YAML.parseDocument(contractText), {
    Node(_, node) {
      if (!node.anchor) return;
      assert.ok(!anchors.has(node.anchor), `duplicate YAML anchor: ${node.anchor}`);
      anchors.add(node.anchor);
    },
  });
});

test('public views cover canonical operations', () => {
  const ids = new Set();
  for (const [name, source] of Object.entries(contract['x-tadoku-sources'])) {
    const view = sourceView(contract, name);
    const sourceOperations = Object.values(contract.paths).flatMap(item => Object.values(item))
      .filter(operation => operation['x-tadoku-source'] === name);
    const viewOperations = Object.values(view.paths).flatMap(item => Object.values(item));
    assert.ok(sourceOperations.length > 0, `${name} has no operations`);
    assert.deepEqual(
      viewOperations.map(operation => operation.operationId).sort(),
      sourceOperations.map(operation => operation['x-legacy-operation-id']).sort(),
      `${name} operations`,
    );
    if (source.exposure === 'public') assert.doesNotMatch(JSON.stringify(view), /\/internal\/v1\/|:8080/);
  }
  for (const item of Object.values(contract.paths)) {
    for (const operation of Object.values(item)) {
      assert.ok(!ids.has(operation.operationId), operation.operationId);
      ids.add(operation.operationId);
      const source = contract['x-tadoku-sources'][operation['x-tadoku-source']];
      assert.equal(operation['x-tadoku-exposure'], source?.exposure, `${operation.operationId} exposure`);
    }
  }
});

test('operations match server generation', () => {
  const owned = [];
  for (const item of Object.values(contract.paths)) {
    for (const operation of Object.values(item)) {
      assert.ok(['public', 'internal', 'callback'].includes(operation['x-tadoku-exposure']));
      owned.push(operation.operationId);
    }
  }
  const generated = [
    ...serverCodegen['output-options']['include-operation-ids'],
    ...callbackServerCodegen['output-options']['include-operation-ids'],
  ];
  assert.equal(new Set(generated).size, generated.length, 'generated operations must belong to one server');
  assert.deepEqual(owned.sort(), generated.sort());
});

test('operation names start with their source', () => {
  assert.deepEqual(misnamedOperations(contract), []);
  const operation = (operationId, source) => ({operationId, 'x-tadoku-source': source});
  const seeded = {paths: {'/x': {parameters: [], get: operation('ContentX', 'Content'), post: operation('X', 'Content'),
    put: operation('ProfileX', 'Content')}}};
  assert.deepEqual(misnamedOperations(seeded), ['X', 'ProfileX']);
});

test('v1 reference lists every token-callable operation with the scopes that admit it', () => {
  const view = v1View(v1Contract);
  const rows = view.info.description.split('\n').filter(line => line.startsWith('| `'));
  const expected = Object.entries(v1Contract.paths).flatMap(([path, item]) => Object.entries(item)
    .filter(([method]) => method !== 'parameters')
    .map(([method, operation]) => {
      const scopes = operation.security.map(requirement => requirement.tadokuOAuth);
      const admits = scopes.some(alternative => alternative.length === 0)
        ? 'any access token'
        : scopes.map(alternative => alternative.map(scope => `\`${scope}\``).join(' and ')).join(' or ');
      return `| \`${method.toUpperCase()} /api/v1${path}\` | ${operation.operationId} | ${admits} |`;
    }));
  assert.ok(expected.length >= 11, `v1 has ${expected.length} operations`);
  assert.deepEqual(rows.sort(), expected.sort());
  assert.ok(rows.includes('| `GET /api/v1/contest-registrations` | ContestRegistrationList | `logs:read` or `logs:write` |'));
  assert.ok(rows.includes('| `GET /api/v1/logs/options` | LogOptionsGet | any access token |'));
  assert.ok(rows.includes('| `DELETE /api/v1/logs/{log_id}` | LogDelete | `logs:write` |'));
  const both = v1View({...v1Contract, paths: {'/x': {summary: 'path summary', get: {operationId: 'Both',
    security: [{tadokuOAuth: ['logs:read', 'profile:read']}]}}}});
  assert.match(both.info.description, /\| `GET \/api\/v1\/x` \| Both \| `logs:read` and `profile:read` \|/);
  assert.doesNotMatch(JSON.stringify(view), /x-tadoku-/);
});

test('public views include the v1 reference', () => {
  const v1 = publicViews(contract, v1Contract).find(({domain}) => domain === 'v1');
  assert.ok(v1, 'no v1 view');
  assert.equal(v1.view.info.title, v1Contract.info.title);
  assert.deepEqual(Object.keys(v1.view.paths).sort(), Object.keys(v1Contract.paths).sort());
});

test('request fields have a maxLength or maxItems, except the allowlisted ones', () => {
  const unbounded = [...unboundedRequestFields(contract), ...unboundedRequestFields(v1Contract).map(name => `v1 ${name}`)];
  assert.deepEqual(unbounded.filter(name => !unboundedAllowlist.includes(name)), [],
    'add maxLength or maxItems to these request fields');
  assert.deepEqual(unboundedAllowlist.filter(name => !unbounded.includes(name)), [],
    'delete these lines from services/tadoku-api/spec/unbounded-request-fields.txt, which only shrinks');
});

test('an unbounded request field is found', () => {
  const string = {type: 'string'};
  const seeded = {paths: {'/x/{id}': {parameters: [{in: 'path', name: 'id', schema: string}], post: {operationId: 'X',
    parameters: [{$ref: '#/components/parameters/Q'}],
    requestBody: {content: {'application/json': {schema: {$ref: '#/components/schemas/Body'}}}}}}},
  components: {parameters: {Q: {in: 'query', name: 'q', schema: {type: 'string', maxLength: 9}}},
    schemas: {Body: {type: 'object', properties: {tags: {type: 'array', maxItems: 5, items: string},
      kind: {type: 'string', enum: ['a']}, at: {type: 'string', format: 'date-time'},
      ids: {type: 'array', items: {type: 'string', format: 'uuid'}}}}}}};
  assert.deepEqual(unboundedRequestFields(seeded), ['Body.ids', 'Body.tags[]', 'X path.id']);
});
