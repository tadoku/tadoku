---
title: Development credentials
description: How the development base generates database and provider credentials, references them in workloads and handles rotation.
---

# Development credentials

Read this when bootstrapping or rotating credentials for the development base.
[Development base](development-base.md) covers activation and data safety.

- `scripts/dev/bootstrap-gitops-secrets.sh` copies the required credentials
  into consumer namespaces and generates the development-only Oathkeeper keys.
  Run it only with explicit credential or bootstrap approval.
- Keep generated keys only in development Kubernetes Secrets or an approved
  encrypted backup.

When operator credentials rotate, rerun the bootstrap script, then perform an
explicitly approved restart of the consumers. Kubernetes does not refresh
environment variables in running processes.
