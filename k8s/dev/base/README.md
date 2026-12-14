# Tadoku development base

**Development only.** This Kustomize root runs only in the Tadoku development
namespaces (`tdk-dev-*`) of the shared homelab production cluster
(`homelab-talos-prod`). Never apply it to another Kubernetes context; it is not
the production
deployment.

- Argo CD owns the always-running base in this directory: automatic migration
  Jobs, base workloads and internal HTTPRoutes.
- dev-cli owns branch overlays, routing overrides, lifecycle markers and
  short-lived branch tasks; see `.dev/config.yaml`.
- The homelab repository owns the Argo CD Application, development Image
  Updater, canonical Envoy ListenerSets and HTTPRoutes, and Lab CA certificates.
- The Postgres operator and Envoy Gateway are platform components that must
  exist before the base syncs.
- Authv2's development image rolls out only after its GHCR package is public;
  delayed public visibility can block its Pod and later sync waves.

Topology, bootstrap, credentials, migrations, verification and
recovery are documented in
[Development base](../../../docs/docs/operations/development-base.md).
