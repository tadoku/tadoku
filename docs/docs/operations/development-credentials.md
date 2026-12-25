---
title: Development credentials
description: How to bootstrap, back up and rotate the development base's credentials.
---

# Development credentials

Read this when bootstrapping or rotating credentials for the development base.
[Development base](development-base.md) covers activation and data safety.

- `bash scripts/dev/bootstrap-gitops-secrets.sh --help` covers the Secret bootstrap
  and the approval it records.
- Keep copies of generated keys outside their Secrets only in an approved
  encrypted backup.

When operator credentials rotate, rerun the bootstrap script, then perform an
explicitly approved restart of the consumers. Kubernetes does not refresh
environment variables in running processes.
