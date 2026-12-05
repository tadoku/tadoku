---
title: Webv3 flagged release
description: How the release-webv3 flag sends named accounts from Webv2 to Webv3 before the host switch, what never redirects, and how to grant or turn off access.
sidebar_position: 3
---

# Webv3 flagged release

Read this when you change the Webv2 redirect, grant an account Webv3 or turn
the release off.

Before the [host switch](webv3-cutover.md), Webv2 answers page requests from
accounts with the `release-webv3` flag with an uncached `302` to the same path on
Webv3; `frontend/apps/webv2/pages/_app.tsx` decides. `WEBV3_URL` selects the
target, as [Webv2 configuration](webv2.md#configuration) describes.

Access is the account IDs in the `release-webv3-access` segment, changed through
the Flipt operator interface as [Feature flags](../architecture/feature-flags.md)
describes:

- **To release to an account,** add its ID to the segment's `entityId`
  constraint. Keep the flag's `enabled` value off: it is the answer for every
  account outside the segment, so turning it on redirects everyone.
- **To turn the release off,** remove the ID, or empty the list. Webv2 serves
  the account again once the API loads its next Flipt snapshot
  (`API_FLIPT_UPDATE_INTERVAL`). No deployment is needed.

`frontend/apps/webv3/e2e/webv2-release-redirect.spec.ts` covers this; it needs
`E2E_FLIPT_URL` set to a port-forward of the development Flipt.
