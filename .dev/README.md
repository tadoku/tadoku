# dev-cli configuration

Tadoku's dev-cli setup for the Tadoku development namespaces (`tdk-dev-*`) of the
shared homelab production cluster (`homelab-talos-prod`); `config.yaml` is the entry
point. `dev up --owner <owner>` provisions and seeds the branch tenant
`tadoku/<route>` before startup; `dev down` removes it. Select the main hostname
before authv2 API writes.

- [Development environment](../docs/docs/develop/environment.md): install dev-cli,
  run, open and clean up a branch.
- [Development data](../docs/docs/develop/development-data.md): seed data,
  branch tenants and migration branches.
- [Development base](../docs/docs/operations/development-base.md): the Argo CD
  base these overlays route around.
- [Acceptance gates](acceptance.md): live checks for routing and sync changes.
