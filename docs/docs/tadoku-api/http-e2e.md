---
title: HTTP end-to-end tests
description: How Tadoku API HTTP golden cases are laid out, seeded, compared and regenerated, and how E2Es authenticate with real JWTs, PostgreSQL permission relationships and local identity accounts.
sidebar_position: 6
---

# HTTP end-to-end tests

Read this when you add or change an operation's HTTP golden cases, fixture
tokens or relationships, or anything that touches the shared identity fixtures.
The general test principles are in [Testing](./testing.md).

## HTTP E2E suite

- Application routers and worker journeys use the restricted `AppPool`.
  Fixture reset and verification SQL use the owner `Pool`; an owner-pool
  application router would bypass the policies the suite must exercise.
- `reset` runs `services/tadoku-api/internal/testpostgres/cleanup.sql`; add
  newly tested mutable tables to that one file. Do not discover tables
  automatically or use `cascade`.
- Cases load their starting data from their own SQL and relationship files;
  fixtures are not generated in Go.
- Lifecycle tests stay focused on startup and shutdown; keep endpoint
  assertions out of them.
- Do not insert test tenants in the shared development base or production
  database.

## HTTP golden cases

Each golden case runs SQL and relationship setup plus a signed HTTP request
through the production router and compares the complete response with its
golden.

### Case table

- Each operation's HTTP tests use one explicit Go golden-case table. Do not add
  separate generated-ID, persistence-readback or hand-decoded response tests
  beside it; persistence assertions belong in repository tests.
- Add a case by adding a descriptive table row and its request and golden files.
  Do not discover cases from directories.
- Declare each operation's access level in
  `services/tadoku-api/e2e/access_level_test.go`; it names the `401_` and
  `403_` cases the operation needs.
- Cover each operation's response mapping, input handling, business rules and
  relevant boundaries.

### Fixture layout

```text
e2e/testdata/<operation>/
  setup.sql              # optional operation-level seed
  setup.<role>.sql       # optional seed for a scenario role's tenant
  relationships.json     # optional operation-level permission relationships
  <status>_<description>/
    setup.sql            # optional
    finalize.sql         # optional final state after the account cast
    relationships.json   # optional permission relationship array
    request.http
    golden.http
```

- Request bodies are JSON only; do not add non-JSON request fixtures.
- A case seed file replaces the operation's file of the same name, a zero-byte
  one opts the case out of it, and a missing one inherits it. Put data most
  cases share in the operation file and add a case file only when a case needs
  different data.

### Relationship files

`relationships.json` is an array of permission relationships:

```json
[
  {
    "tenant": "tadoku/prod",
    "object": "app:root",
    "relation": "admins",
    "subject": "user:11111111-1111-4111-8111-111111111111"
  }
]
```

The harness replaces every stored relationship with the
[production baseline](./scenario-fixtures.md#production-baseline) and these
rows, so an absent file grants no roles. A row's tenant must be registered by
then: for a test tenant, insert its registry row in the case's `setup.sql` with
`on conflict (key) do nothing`. Scenario cases put test-tenant SQL in
`setup.<role>.sql`; see
[Golden cases and journeys as scenarios](./scenario-fixtures.md#golden-cases-and-journeys-as-scenarios).

### Comparison

- Compare the response directly; do not decode it into the generated types the
  handler uses.
- Explicit seed IDs, a per-case UUID source and frozen business time make
  responses deterministic; see [Time in tests](#time-in-tests). Never rewrite
  SQL inside a test connector or rewrite response fields. The one exception is
  a scenario case's
  [tenant alias](./scenario-fixtures.md#golden-cases-and-journeys-as-scenarios).

### Regenerating goldens

Tests never rewrite goldens by default. To regenerate existing goldens
intentionally, run this uncached command from the repository root:

```sh
TADOKU_GOLDEN_SOURCE_ROOT="$PWD/services/tadoku-api/e2e/testdata" \
  bazel test //services/tadoku-api/e2e:e2e_test \
  --test_env=TADOKU_GOLDEN_SOURCE_ROOT \
  --test_arg=-update-goldens \
  --sandbox_writable_path="$PWD/services/tadoku-api/e2e/testdata" \
  --cache_test_results=no \
  --test_output=all
```

It rewrites only existing goldens with an expected status. Review every
rewritten path and the complete Git diff, then explain the intentional contract
change in the PR body.

## Authentication in E2Es

- Endpoint E2Es run through the production JWT and ban middleware and the real
  permission checker on the restricted `AppPool`. Never substitute passthrough
  middleware, inject an identity or administrator claim, or install an
  always-allow permission checker.
- Put synthetic signed tokens in `request.http` and required role
  relationships in the case's `relationships.json`. Public scenarios use signed
  `guest` tokens, as the gateway does.
- Keep the full invalid-credential, role, ban and permission-store matrix at
  the shared middleware boundary instead of repeating it for every endpoint.
  No test endpoint is added to production.

### Time in tests

- `TestMain` fixes `jwt.TimeFunc` at the signed fixtures' verification
  instant. Only a test whose tokens are signed at another time writes it, and
  it restores the fixture instant in cleanup.
- A test outside the golden and journey runners that needs fixed business time
  attaches a `timex.Clock` to its requests' contexts with `timex.WithClock`, or
  wraps them in `timex.TheWorld` (`atFixtureInstant` for the fixture instant),
  never the whole suite. Before a `TheWorld` scope returns, release and await
  every in-flight request, on failure paths too.
- Tests that use `timex.TheWorld`, `uuid.SetRand` or `jwt.TimeFunc`, and
  their parents, must not call `t.Parallel`.

Latency-padding checks with `testing/synctest` test timer policy only: keep the
real router, restricted role, admission store and transactional writes, and
keep the real-clock minimum-delay and cost-12 password checks. Create and close
bubble clients and pools inside the bubble, use synchronous Valkey
(`DisableAutoPipelining`), close the local JWKS server before measuring timers,
and never reuse HTTP keep-alive connections across bubbles.

### Signing a new fixture token

Reuse an existing signed request when only its relationships change.
When a scenario needs different JWT claims, generate a new synthetic key and
token locally with Node's built-in cryptography, then append the printed public
JWK to the existing `keys` array without removing any checked-in keys. Run this
from the repository root with Node.js and `jq` installed:

```sh
fixture_output=$(mktemp)
node <<'NODE' > "$fixture_output"
const { generateKeyPairSync, randomUUID, sign } = require("node:crypto");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = `tadoku-fixture-${randomUUID()}`;
const publicJWK = {
  ...publicKey.export({ format: "jwk" }),
  kid,
  use: "sig",
  alg: "RS256",
};
const claims = {
  iss: "http://oathkeeper-api/",
  sub: "22222222-2222-4222-8222-222222222222",
  iat: 1789214400,
  nbf: 1789214400,
  exp: 1789218000,
  type: "user",
  tenant: "tadoku/prod",
  session: {
    identity: {
      traits: {
        display_name: "Fixture User",
        email: "fixture@example.test",
      },
    },
  },
};
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const signingInput = `${encode({ alg: "RS256", typ: "JWT", kid })}.${encode(claims)}`;
const signature = sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url");

process.stdout.write(JSON.stringify({ publicJWK, token: `${signingInput}.${signature}` }, null, 2));
NODE

jq --slurpfile fixture "$fixture_output" \
  '.keys += [$fixture[0].publicJWK]' \
  services/tadoku-api/e2e/testdata/authentication.jwks.json \
  > services/tadoku-api/e2e/testdata/authentication.jwks.json.new
jq -r .token "$fixture_output"
```

- Review the `.new` JWKS before replacing the fixture, and paste the printed
  token into the new `request.http`.
- Editing claims in a token by hand invalidates its signature; rerun the recipe.
- Never use production signing keys or tokens in fixtures.

## Local account fixtures

`services/tadoku-api/e2e/testdata/accounts.sql` seeds the fixed account cast
with cheap cost-4 hashes; timing, throttle and password-policy checks keep
production cost 12. Golden-case resets load the case `setup.sql` before the
cast and the resolved `finalize.sql` after it, so put final absence mutations in
`finalize.sql` to stop the cast resurrecting a user the case removes. Journeys
do not load `finalize.sql`; scenarios that need a different account population
reset PostgreSQL with their own explicit seed.

## Email gateway fixture

[HTTP email gateway fixture](./http-email-gateway.md) covers cookie and bearer
routing through checksum-pinned Oathkeeper, including local checks of rendered
production gateway rules.
