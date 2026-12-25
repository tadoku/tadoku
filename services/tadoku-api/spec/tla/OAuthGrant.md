# OAuthGrant

`OAuthGrant.tla` models one OAuth grant at the token endpoint: authorization
codes, refresh-token rotation with a 30 s grace window, and the user revoking
the grant, under two concurrent requests that may present any code or token
issued so far. Its actions are named after the code that implements them, in
`features/oauth/token_service.go`, `features/oauth/refresh_service.go` and the
`sql/oauth` queries.

Run it with `bazel test //services/tadoku-api/spec/tla:oauthgrant_test`.

## Design the model checks

The endpoint must keep to these for the invariants to hold:

- A request looks its credential up by hash without a lock, then locks the
  grant row (`SELECT ... FOR UPDATE`), re-reads the credential and decides in
  that transaction. Revoking the grant takes the same lock. Deciding on the
  unlocked lookup breaks single use and revocation. To judge a code's expiry
  or a grace window, read the time after the lock, with `clock_timestamp()` or
  `time.Now()`, not `now()`, which is the time the transaction started.
- A used code keeps its row until after it expires, so a replay is recognised.
  The endpoint checks for a replay before it checks expiry, and a replay
  revokes every token of the lineage the code started.
- A refresh token is accepted when it is not revoked and either was never used
  or is inside the 30 s grace window from its first use. Accepting it revokes
  every other token of its lineage, marks it used and issues the next pair, so
  a retry inside the window supersedes the pair the first request got.
- Presenting a refresh token the endpoint does not accept revokes the whole
  grant and every token in it.
- Revoking the grant revokes every token in it; a code issued before the
  revocation no longer redeems.

## Invariants

The last column names the rule in the
[OAuth threat model](../../../../docs/docs/architecture/oauth-threat-model.md).

| Invariant | Meaning | Rule |
| --- | --- | --- |
| `CodeSingleUse` | No code yields tokens twice, even to concurrent requests. | 3 |
| `CodeUnexpired` | An expired code yields no tokens. | 3 |
| `ReplayRevokesIssued` | Once a used code is presented again, no token issued from it, or rotated from one, stays live. | 3 |
| `ReuseRevokesGrant` | Once a refresh token is reused, no token of the grant stays live. | 5 |
| `RevokedGrantIssuesNothing` | A revoked grant has no live token, so it never yields a new one, whatever requests were in flight. | 12 |
| `OneLiveRefreshPerLineage` | Outside its grace window a lineage has at most one refresh token the endpoint accepts, so two clients cannot both keep one; inside it, only the token used last is accepted again. | 5 |

CI runs the model, `OAuthGrant_codes.cfg` with two requests racing for one
code, and a mutant for each that TLC must catch:

| Mutant | Bug | Violates |
| --- | --- | --- |
| `OAuthGrant_retry_keeps_sibling.sed` | A rotation inside the grace window keeps the pair the first request got. | `OneLiveRefreshPerLineage` |
| `OAuthGrant_prelock_read.sed`, on `OAuthGrant_codes.cfg` | `exchangeCode` decides on the code it read before taking the grant lock. | `CodeSingleUse` |

## Not modelled

- Time: code lifetimes and grace windows lapse through their own actions at
  any point. That a retry must not restart a grace window is a timing rule the
  model cannot see; the rule 5 negative E2E test must cover it.
- Access-token (1 hour) and refresh-token (90 days unused) expiry: they only
  end tokens.
- More than one grant: consent after a revocation creates a new grant.
- A code's binding to its app, redirect URI and PKCE challenge: a mismatched
  request fails before it uses the code, so it never reaches the steps
  modelled here. The rule 3 negative E2E tests cover it.
- Device codes (RFC 8628): once a code is approved, `redeemDevice` locks the
  grant before the device code row and reads both after locking, so concurrent
  polls take turns, and a revoked grant refuses the redemption. An approved code
  issues tokens once and starts a new lineage, which the refresh actions here
  then cover.
