# Review rules

tools/check sends these rules, the diff and the pull request description to a local model (tools/review/review.py).
Each line: ledger ID (more IDs when one rule covers several), the rule, then the refactor or static check that
would replace it. When that check lands, its pull request deletes the line here. Add a line only for a judgment no
check can make, and confirm the review reports a violation of it seeded into a merged pull request.

## Backend design (services/tadoku-api)

- api1-11: A new feature operation belongs to the feature that owns the tables it reads and writes, not to the page or URL that calls it. Refactor: sqlstyle owners per query (W4a) covers SQL.
- api1-22: app/ passes domain values to features; it never builds a feature's result struct field by field. Refactor: unexported fields and constructors on feature result types.
- api1-33, api1-34: A feature other than features/authz never refuses with Forbidden/Unauthorized from role or permission facts, and facts about other users never authorize the actor or get cached. Refactor: move caches out of fact-owning features.
- arch-53: authz.Roles.UserRoles describes another user's roles; never branch an access decision on its result. Refactor: rename to DescribeRoles returning a type without Require methods.
- arch-40: Permissions and bans are read from storage per request: no package-level maps, sync.Map or token claims holding them. Refactor: gopolicy rule against package-level state in features/authz and internal/permissions.
- arch-79: Code that decides access calls a permission check, not Relationships.Read followed by its own comparison. Refactor: Read returns a type that cannot be compared to an actor.
- api1-45: fmt.Errorf context names the operation or identifier; it does not restate the callee or say "failed to". Refactor: none.
- api1-46: In request validation (features/, app/, domain/), a new errx.NewInvalidInputError message is built from input values (fmt.Sprintf, concatenation) or names no field; a fixed literal naming the field complies. Refactor: domain returns typed reasons.
- api1-57: A new comment inside a function body only restates the code next to it, such as "// loop over entries"; comments state caller constraints or reasons. Refactor: none.
- api1-58, api1-59: app/api and transport/http files group one functionality under a descriptive name; constructors and middleware wiring stay out of endpoint files. Refactor: *_middleware.go naming rule.
- api1-60: Add no service identity, audience check, token type or authorization feature the description does not ask for. Refactor: none.
- api1-12: Repository functions only query and map rows: no business conditions beyond error, NULL and rows-affected mapping. Refactor: repositories return typed rows; services decide.
- api1-21, arch-17: A new exported service method whose body only returns one repository write (insert, update or delete) with its own arguments, so the application assembles the feature's write. Reads, validation and methods isolating authorization, a provider, a transaction or a convention are fine. Refactor: writes take a value only the feature's Prepare* builds.
- api1-42: Test providers and adapters against the real dependency (boundary test, testflipt, HTTP E2E), not a hand-written double of an internal/ port. Refactor: test-type rule banning port doubles outside infra/.
- api1-105, arch-13: Keep service, repository and store code in their own files and keep decisions that change together (storage mapping, cache keys, provider adaptation) with one owner. Refactor: repositories under features/<f>/internal/repository.
- arch-20: infra adapters expose domain types; wire formats, generated rows and provider errors stay inside them. Refactor: repository-signature check over infra/* exports.
- arch-25: Business decisions live in the owning feature, pure shared rules in domain/; app/api handles requests and app/worker runs jobs without deciding business rules. Refactor: none.
- api1-125: Contest-window decisions call domain/contestwindow predicates, and SQL binds the computed bounds, never now(). Refactor: unexport the window fields behind a contestwindow type.
- arch-55: An app/ operation that writes languages (shared data) calls RequireProductionAdmin before the write. Refactor: repopolicy call-order rule.
- api1-150: Map a SQLSTATE to a client error in a repository only for a named constraint whose violation means that error. Refactor: IsUniqueViolation(err, constraint) helper.
- api1-158: Startup and health checks only probe providers; they never write, migrate or call business operations. Refactor: health checks take a probe-only interface.
- arch-12: A write that accepts unchecked input validates it itself; callers never have to call a separate Validate first. Refactor: write inputs with unexported fields built by Validate*.
- arch-11, ops-20: A new exported function or type documents that callers must call another function of the same API before or after it, or pre-validate or pre-normalize its input. A value only a Prepare* or Validate* constructor can build, running in a transaction and holding a lock are not such duties. Refactor: none.
- arch-14: A new parameter or option field that every call site in the change sets to the same constant. Refactor: analyzer for params every caller sets alike.
- arch-15, arch-23: A new helper that only calls one other function with its own arguments and has a single caller, or a chain of such helpers. Refactor: none.
- arch-16, arch-31: Add no exported identifier, hook or extension point without a current caller, except building blocks of a declared core package. Refactor: go/types unused-export analyzer.
- arch-18: Do not merge unrelated responsibilities into one package or file. Refactor: none.
- api1-87, api1-94: A new function has a run of more than 40 consecutive non-blank lines that is not one statement or data table. Refactor: golayout threshold.
- arch-49: Gateway rules for /api/internal/identity/* use only the anonymous authenticator and are not exempted from the ban middleware. Refactor: generate rules from the spec.
- api1-8, api1-35: New code keeps data that cannot be rebuilt from PostgreSQL or a provider in Valkey or in a type named *Store, or names a type holding authoritative PostgreSQL data a Store. Refactor: an e2e mode that flushes Valkey between journey steps.
- api1-51: A new request path that judges contest windows reads business time before taking the users row lock or more than once, or a helper it calls reads the clock instead of taking the instant. Refactor: an e2e clock that counts reads per request.
- api2-173: A new public operation (no authentication) lets the caller choose an email's recipient or content, such as a send or contact endpoint. Refactor: mark email-writing operations in the access-level table.
- api1-49: A feature *Request type gets an exported field that only the feature sets, such as an actor ID, business-time year or recorded-at; it is unexported with a getter, while fields clients set (a contest ID, language codes) stay exported. Refactor: gopolicy rule against a feature assigning an exported field of its own *Request type.

## Transactions, jobs and data

- api1-24, api2-115, api2-123, api2-165, arch-34, arch-78: Enqueue every returned Jobs, audit.Record, email Write and relationship writes (incl. RevokeObject) in the business write's transaction; return their errors; no second transaction. Refactor: gopolicy consumption rule.
- api1-144: Open a transaction only when the operation makes more than one dependent write or needs a lock. Refactor: flag RunInTransaction callbacks with one repository call.
- api1-145: Finish every query and row iteration before the transaction callback returns; no rows or cursors escape it. Refactor: repository-signature rule on pgx.Rows.
- api1-146: Inside a RunInTransaction callback, run no SQL in parallel (goroutines, errgroup) and make no Valkey, Flipt, HTTP or SMTP call, including through a feature or app helper. Refactor: RunInTransaction marks the context and the Valkey, HTTP and SMTP clients refuse a marked context.
- api1-151: Never retry or replay a failed transaction, and never treat a 503 as a safe retry signal. Refactor: package-wide transactional index in gopolicy.
- api2-176: A transaction that locks both rows locks the accounts row before the users row. Refactor: one lockAccountThenUser helper.
- api1-113: A new trigger only maintains derived data every writer must keep consistent, and the description names that derived table. Refactor: none (migrationsafety requires the label).
- api1-116: A new or changed trigger ships without integration tests that pin what an insert, an update and a delete on its table each change in the derived rows. Refactor: a catalog test running insert, update and delete for each approved trigger.
- api1-118: New tables and columns use not null, check, unique and foreign-key constraints and indexes for integrity and lookups. Refactor: catalog test for FK indexes and PKs.
- api2-148: An index on session or recovery-token expiry ships with a measured plan in the description. Refactor: migrationsafety EXPLAIN artifact.
- api1-126, api1-127, api1-128: A SQL rewrite that aggregates after pagination, adds a lateral limit 1 lookup or aggregates before a presentation lookup ships without a queryclimb measurement in the description showing it faster with unchanged results (empty pages; missing, deleted and cross-tenant rows). Refactor: the perf(...) pull request body gate requiring a passed queryclimb summary.
- api1-191: In a .tla model, one locking statement is one action; multi-lock transactions use a program counter; read-then-write splits into two actions. Refactor: none.
- api1-190: A .tla model adds an action for an SQL query or Go transition not named like the query (sqlc -- name:) or Go function, or splits one query across actions. Exempt: the read/write and per-lock steps api1-191 requires (such as ReplayCheck, ReplayInsert) and existing names. Refactor: Sources: blocks pair actions with sqlc names.
- ops-133: A new INVARIANT or PROPERTY in a TLA+ .cfg ships without a mutant or a described TLC run showing it fails against a deliberate bug. Refactor: tlc_test mutants with one entry required per INVARIANT or PROPERTY.
- api2-119: A job payload carries the smallest sufficient facts: an ID for current state, a snapshot only for publication-time facts. Refactor: none.
- api2-151, api2-153: A second version of a job family states in the description whether versions overlap safely, how idempotency spans them and which rollback versions stay processable. Refactor: none.
- api2-161, api2-164: Never redirect a failed v1 job row to v2 or relabel stored rows; archive or conversion code needs a deterministic, lineage-preserving design. Refactor: reviewed tadoku-worker convert command.
- api2-125, api2-126: A new or changed job handler has an effect that is unsafe to repeat or reorder, or calls a provider without a timeout or ignores context cancellation. Refactor: a worker harness that delivers every job twice, shuffled and with a cancelled context.
- api2-118, api2-150: A change alters a released job version's handler behaviour, or how a handler or producer interprets an existing payload field, instead of adding a new versioned type. Refactor: none.

## Backend tests

- api2-1, api2-2: A new test asserts a production contract, persistence or a nontrivial rule; no tautological, constant, schema-equality or pass-through assertions. Refactor: none.
- api2-3, api2-8, api2-59: Do not repeat per operation what a shared boundary test covers (credential, role, ban and permission-store matrix, dependency failures, route ownership). Refactor: mark access-matrix rows in the case table.
- api2-4: Do not export internals, widen Bazel visibility or add dependencies or abstractions only so a test can assert. Refactor: ban export_test.go plus a test-only-export scan.
- api2-5: When the diff deletes tests, it adds no equivalent coverage elsewhere unless the description asks for it. Refactor: none.
- api2-26, api2-27, api2-28: rapid property tests only for combinatorial rules with an independent model, drawing from small pools through public constructors; stateful tests use T.Repeat with real storage. Refactor: none.
- api2-38, api2-40: A lifecycle test (process startup or shutdown) asserts endpoint responses, or a new E2E test decodes an operation's ordinary response by hand instead of adding a golden case. Refactor: goldens keyed by operation ID.
- api2-37: A golden case's starting data comes from a Go helper, constant or Exec in test code instead of the case's own SQL and relationship files. Refactor: case functions get no database handle.
- api2-43: A new operation (route) ships without any 4xx case for its input handling or business rules. Refactor: none.
- api2-51, api2-57: Tests never rewrite SQL or response fields (only the tenant alias) and run through the production JWT/ban middleware and permission checker. Refactor: single middleware constructor.
- api2-99, api2-104, api2-106, api2-107: Journeys cover important user flows; others replays only add information; verify steps check only unexposed effects and select application-supplied columns. Refactor: verify steps declare columns.
- api2-63: A test that uses timex.TheWorld with a private router leaves the scope without releasing and awaiting that router's in-flight requests, failure paths included. Refactor: route s.serveWith through the shared in-flight counter.
- api2-61: A test calls withJWTTime although its tokens are signed at the fixture instant. Refactor: withJWTTime derives the instant from the signing fixture.
- api2-25, api2-66: Code that a testing/synctest bubble calls, also through a helper, uses a pool or Valkey client opened outside the bubble. Refactor: the bubble receives a fixture value holding its own pools and clients.
- api2-65: A new testing/synctest latency check has no real-clock minimum-delay test and cost-12 password check of the same route beside it. Refactor: a test-inventory rule pairing each newBubbleRouter test with a real-clock test.
- api2-94, api2-96: A parallel test writes shared reference data (such as languages) or canonical-tenant rows, or a serial test that writes shared reference data does not restore it. Refactor: leftoverSharedState compares every reference table.
- api2-87: Scenario setup (afterSeed of a scenario case or journey) makes a process-wide change, such as grants, DDL, truncation, shared reference data or package globals; such cases stay on the serial runners. Refactor: afterSeed receives a tenant-scoped handle.
- api2-110: A serial journey installs a fault after reset (a revoked grant, dropped trigger or changed setting outside the schema fingerprint and Flipt) and does not remove it in cleanup. Refactor: afterReset installs faults only through runner methods that register their inverse.
- api1-70: A change alters what an existing operation returns for a valid request, such as which rows, their order, limits, an empty result or the success status, and the description neither states that change nor calls it breaking. Refactor: golden HTTP cases per operation.

## Frontend

- fe-52: In apps/webv2 forms, wrap custom inputs such as the code editor with useController(). Refactor: retiring webv2.
- fe-74, fe-76, fe-82: Keep a section in its screen until it repeats or has its own states; extracted pattern components take data and callbacks, own no effects and are named for the task. Refactor: none.
- fe-83, fe-84: Publish from paper-ui only for at least two consumers with no app data, routing or business rules. Refactor: none.
- fe-104, fe-105: A new or changed catalogue pattern document omits or fills with placeholders its anatomy and content order (what each action does), reachable states, responsive behaviour, which data and effects the screen owns, guidance or export, composed controls or a consuming screen; or its fixtures use placeholder data (lorem ipsum, foo). Refactor: none (validatePatternDocument checks only that fields exist).
- fe-103: Use filters to narrow one view and tabs to switch between views. Refactor: none.
- fe-124, fe-127: New app markup restyles a paper-ui component's look with its token utilities instead of using the component, or a new token repeats an existing token's role under a new name; role tokens may share values (skeleton, disabled). Refactor: none.
- fe-128: Code or tests under frontend/apps/ select or style paper-* part names; tests select by role, label or text. paper-ui's own code is exempt. Refactor: HeatmapChart exposes its measurement.
- fe-196, ops-26: Webv3 holds no CMS page copy; public page text (About, Contact) is edited in the admin CMS, never in code, migrations or SQL. Refactor: none.
- fe-207, fe-235: Webv3 never decides registration deadlines, language rules or scores; it shows the API's answer. Refactor: lint for arithmetic on score identifiers.
- fe-220: A new message for a refused write (the API said no) does not say that nothing changed, or a message for an unavailable write (no answer) claims the change saved or failed. Refactor: typed message table.
- fe-273: Browser tests check what a page shows for an API answer; API golden cases own the rules behind it. Refactor: none.
- fe-270: A browser spec needs data that only the development seed provides, such as a seeded account's logs or a seeded round, instead of creating it in its setup. Refactor: run the release-gate suite on an unseeded tenant.
- fe-66: A diff that adds an oxlint-disable-next-line paper/no-effect exception adds or changes no spec, and has no Verification line, that exercises what the allowed effect does. Refactor: none (check_pr_diff.sh requires a spec in the same app; whether it covers the journey is judgment).
- ops-154: k8s/dev/base/frontend-start.cjs maps env to config only: no file watching, child processes or extra servers. Refactor: grep check on that file.

## Scripts

- ops-108: A new or changed script under scripts/ or tools/ uses repository-relative paths without anchoring them to the root: git rev-parse --show-toplevel or its own location (BASH_SOURCE, __file__, import.meta.url). Refactor: one shared root-resolution helper.

## Pull request description

- ops-127: A frontend change's Verification used localhost, a mocked API, an injected identity or an auth bypass instead of a branch host with real login, gateway and API. Refactor: typed evidence manifest.
- api2-171: The description reports live branch verification with a production or borrowed session instead of an approved session or a branch-owned fixture. Refactor: verify-tadoku evidence field.
- arch-69: A feature-flag change's Verification presents protocol-fixture runs as real-API proof of defaults, provider errors or tenant isolation. Refactor: none.
- ops-126: A Verification line is only a placeholder, such as "- n/a", "none" or "TODO", naming no check. Refactor: check_pr_body.py filler list.
- api2-56: The "## Golden changes" text contradicts a rewritten golden's diff, such as calling a changed status or field "formatting only". Refactor: generated per-operation golden summary.
- api2-112: A Flipt provider or SDK change is verified only with the protocol fixture and the description claims nothing more is needed. Refactor: none.
- arch-64: The change removes a release check before its replacement behaviour is verified, or removes a gateway permission or provider state that existing callers still use. Refactor: none.
- api2-159: A pull request that removes a job type's registration or payload golden does not state that no supported producer rollback can emit that type and that every supported worker rollback handles every version that may still be queued. Refactor: a release manifest of supported rollback revisions.
