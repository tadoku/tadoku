# Tadoku API

Tadoku's only backend. A separate `tadoku-worker` process runs its background
jobs. Its HTTP contract [`spec/openapi.yaml`](spec/openapi.yaml) is generated
from the fragments in [`spec/openapi/`](spec/openapi/).

From the repository root, `tools/check` runs the generators and checks for your
changed paths. Tests need the disposable services from
`eval "$(tools/test-services.sh up)"`.

Documentation starts at the [Tadoku API overview](../../docs/docs/tadoku-api/index.md).
Deferred cleanup is tracked in the [migration log](MIGRATION_LOG.md).

Throwaway line for the Gate 3 branch deploy check; this change is never merged.
