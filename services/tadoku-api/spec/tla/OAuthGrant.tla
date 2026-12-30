---- MODULE OAuthGrant ----
\* One OAuth grant at Tadoku's token endpoint: authorization codes redeemed
\* once, refresh tokens rotated on use with a grace window for a retried
\* request, and the user revoking the grant, under concurrent requests: rules
\* 3, 5 and 12 of docs/docs/architecture/oauth-threat-model.md, named after
\* the code below.
\*
\* Sources:
\*   services/tadoku-api/features/oauth/authorize_service.go (Decide)
\*   services/tadoku-api/sql/oauth/authorize.sql (InsertAuthorizationCode)
\*   services/tadoku-api/features/oauth/token_service.go (exchangeCode)
\*   services/tadoku-api/features/oauth/refresh_service.go (refresh, Revoke)
\*   services/tadoku-api/sql/oauth/token.sql (FindAuthorizationCode, UseAuthorizationCode, RevokeLineage)
\*   services/tadoku-api/sql/oauth/token.sql (FindToken, LockGrantByID, UseRefreshToken)
\*   services/tadoku-api/sql/oauth/oauth.sql (RevokeGrant, PurgeExpiredAuthorizationCodes)
\*   services/tadoku-api/features/oauth/oauth_service.go (RevokeDevelopmentToken)
\*   services/tadoku-api/features/oauth/oauth_apps_service.go (RemoveConnection, EndUserGrants, DeleteApp)
\*   services/tadoku-api/features/oauth/moderation_service.go (Moderate)
\*   services/tadoku-api/sql/oauth/apps.sql (RevokeUserGrants, RevokeUserTokens, RevokeAppGrants, RevokeAppTokens, DeleteApp)
\*
\* The grant belongs to one user and one app. Each code the user approves
\* starts a lineage: the access and refresh token pair its redemption issues
\* and every pair rotated from it. A grant can hold several lineages, such as
\* one app signed in on two machines. A token here is one pair: revoking it ends
\* both; rotating it ends its access token at once (RevokeLineage keeps only the
\* presented refresh token) and its refresh token when the grace window closes.
\*
\* A request presents any code or refresh token issued so far, so the model
\* covers a client retrying, a client racing itself and a thief holding a copy.
\* A request first looks its credential up by hash without a lock, then locks
\* the grant row (SELECT ... FOR UPDATE), re-reads the credential and commits
\* its decision in that transaction. Every writer of the grant takes the same
\* lock, so each commit and each revocation is one step.
\*
\* Lifetimes are deadlines that lapse through their own actions, so TLC tries
\* every point: a code's 60 s (5 minutes on the code page) and a rotated
\* refresh token's 30 s grace window. Access token expiry (1 hour) and refresh
\* token expiry (90 days unused) and deletion of expired tokens are outside
\* the model. Revocation with an unknown token has no effect (a stuttering step).
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Requests, Codes, MaxTokens

VARIABLES
    revoked,        \* the grant is revoked: by its user, or by reuse detection
    code,           \* each code: "none" before consent, "issued", "used" or "purged"
    expired,        \* each code's lifetime has lapsed
    tokens,         \* each token pair issued, in order: its lineage and state
    req,            \* each request: what it presents, and the code state its unlocked lookup saw
    redeemed,       \* ghost: successful redemptions of each code
    lateRedeem,     \* ghost: a code was redeemed after it expired
    replayed,       \* ghost: a replay found the used code on the second read
    reuse           \* ghost: a revoked refresh token, or one past its window, was presented

vars == <<revoked, code, expired, tokens, req, redeemed, lateRedeem, replayed, reuse>>
Idle == [pc |-> "idle", target |-> 0, seen |-> "none"]
TokenIds == 1..Len(tokens)

\* The token endpoint accepts a refresh token that is not revoked, and was not
\* rotated or is still inside its grace window.
Accepts(t) == ~tokens[t].revoked /\ (~tokens[t].rotated \/ tokens[t].grace)

TypeOK ==
    /\ revoked \in BOOLEAN
    /\ code \in [Codes -> {"none", "issued", "used", "purged"}]
    /\ expired \in [Codes -> BOOLEAN]
    /\ \A t \in TokenIds : tokens[t] \in
           [lineage : Codes, rotated : BOOLEAN, grace : BOOLEAN, revoked : BOOLEAN]
    /\ \A r \in Requests : req[r] \in [pc : {"idle", "code", "refresh"},
                                       target : {0} \cup Codes \cup 1..MaxTokens,
                                       seen : {"none", "issued", "used"}]
    /\ redeemed \in [Codes -> Nat]
    /\ lateRedeem \in BOOLEAN
    /\ replayed \in [Codes -> BOOLEAN]
    /\ reuse \in BOOLEAN

Init ==
    /\ revoked = FALSE
    /\ code = [c \in Codes |-> "none"]
    /\ expired = [c \in Codes |-> FALSE]
    /\ tokens = <<>>
    /\ req = [r \in Requests |-> Idle]
    /\ redeemed = [c \in Codes |-> 0]
    /\ lateRedeem = FALSE
    /\ replayed = [c \in Codes |-> FALSE]
    /\ reuse = FALSE

NewToken(c) == [lineage |-> c, rotated |-> FALSE, grace |-> FALSE, revoked |-> FALSE]
Revoke(tok) == [tok EXCEPT !.revoked = TRUE, !.grace = FALSE]
RevokeAll(ids) == [t \in TokenIds |-> IF t \in ids THEN Revoke(tokens[t]) ELSE tokens[t]]

----
\* Authorization endpoint and deadlines.

\* The user approves consent: the app gets a code for the grant.
InsertAuthorizationCode(c) ==
    /\ ~revoked
    /\ code[c] = "none"
    /\ code' = [code EXCEPT ![c] = "issued"]
    /\ UNCHANGED <<revoked, expired, tokens, req, redeemed, lateRedeem, replayed, reuse>>

\* Expiry stops redemption. Replay detection lasts until the worker removes the row.
CodeExpires(c) ==
    /\ code[c] # "none"
    /\ ~expired[c]
    /\ expired' = [expired EXCEPT ![c] = TRUE]
    /\ UNCHANGED <<revoked, code, tokens, req, redeemed, lateRedeem, replayed, reuse>>

\* The worker can remove an expired code after 28 days, even between a
\* request's two reads. The untimed model permits that at any point after expiry.
PurgeExpiredAuthorizationCodes(c) ==
    /\ expired[c]
    /\ code[c] # "purged"
    /\ code' = [code EXCEPT ![c] = "purged"]
    /\ UNCHANGED <<revoked, expired, tokens, req, redeemed, lateRedeem, replayed, reuse>>

\* A rotated refresh token's grace window closes.
GraceEnds(t) ==
    /\ tokens[t].grace
    /\ tokens' = [tokens EXCEPT ![t].grace = FALSE]
    /\ UNCHANGED <<revoked, code, expired, req, redeemed, lateRedeem, replayed, reuse>>

----
\* Token endpoint, grant_type=authorization_code.

\* The unlocked lookup by hash. What it saw must not decide anything: a
\* concurrent request may use the code before this one takes the lock.
FindAuthorizationCode(r, c) ==
    /\ req[r].pc = "idle"
    /\ code[c] \in {"issued", "used"}
    /\ req' = [req EXCEPT ![r] = [pc |-> "code", target |-> c, seen |-> code[c]]]
    /\ UNCHANGED <<revoked, code, expired, tokens, redeemed, lateRedeem, replayed, reuse>>

\* LockGrantByID, then the code read again under the lock: a used code is a
\* replay and RevokeLineage revokes every token of its lineage (rule 3), checked
\* before expiry; an expired code or a revoked grant fails; otherwise
\* UseAuthorizationCode marks it used and the lineage's first pair is issued.
ExchangeCode(r) ==
    LET c == req[r].target IN
    /\ req[r].pc = "code"
    /\ IF code[c] = "used"
       THEN /\ tokens' = RevokeAll({t \in TokenIds : tokens[t].lineage = c})
            /\ UNCHANGED <<code, redeemed, lateRedeem>>
       ELSE IF expired[c] \/ revoked
       THEN UNCHANGED <<code, tokens, redeemed, lateRedeem>>
       ELSE /\ code' = [code EXCEPT ![c] = "used"]
            /\ tokens' = Append(tokens, NewToken(c))
            /\ redeemed' = [redeemed EXCEPT ![c] = @ + 1]
            /\ lateRedeem' = (lateRedeem \/ expired[c])
    /\ replayed' = [replayed EXCEPT ![c] = @ \/ code[c] = "used"]
    /\ req' = [req EXCEPT ![r] = Idle]
    /\ UNCHANGED <<revoked, expired, reuse>>

----
\* Token endpoint, grant_type=refresh_token.

FindToken(r, t) ==
    /\ req[r].pc = "idle"
    /\ req' = [req EXCEPT ![r] = [pc |-> "refresh", target |-> t, seen |-> "none"]]
    /\ UNCHANGED <<revoked, code, expired, tokens, redeemed, lateRedeem, replayed, reuse>>

\* LockGrantByID, then the token read again under the lock: a token the
\* endpoint does not accept is a reuse and RevokeGrant ends the grant (rule 5). Revoking the grant revokes every token, so
\* a revoked grant lands here too. An accepted token revokes every other token
\* of its lineage (RevokeLineage), is marked used (UseRefreshToken) and so
\* inside its grace window, and issues the
\* lineage's next pair, so a retry inside the window supersedes the pair the
\* first request got. The window runs from the token's first use: a retry must
\* not restart it, which this untimed model cannot tell apart.
Refresh(r) ==
    LET t == req[r].target
        f == tokens[t].lineage
    IN
    /\ req[r].pc = "refresh"
    /\ IF Accepts(t)
       THEN /\ tokens' = Append(
                   [s \in TokenIds |->
                       IF s = t THEN [tokens[s] EXCEPT !.rotated = TRUE, !.grace = TRUE]
                       ELSE IF tokens[s].lineage = f THEN Revoke(tokens[s])
                       ELSE tokens[s]],
                   NewToken(f))
            /\ UNCHANGED revoked
       ELSE /\ revoked' = TRUE
            /\ tokens' = RevokeAll(TokenIds)
    /\ reuse' = (reuse \/ tokens[t].revoked \/ (tokens[t].rotated /\ ~tokens[t].grace))
    /\ req' = [req EXCEPT ![r] = Idle]
    /\ UNCHANGED <<code, expired, redeemed, lateRedeem, replayed>>

----
\* Revoke at the revocation endpoint, Connected apps (RemoveConnection) or a
\* development token, EndUserGrants on a password recovery, Moderate rejecting
\* the app, and DeleteApp by its owner or Moderate. Each locks the grant row
\* first, the app-wide ones through their UPDATE or DELETE, and ends the grant
\* and all its tokens in one transaction (rule 12).
RevokeGrant ==
    /\ ~revoked
    /\ revoked' = TRUE
    /\ tokens' = RevokeAll(TokenIds)
    /\ UNCHANGED <<code, expired, req, redeemed, lateRedeem, replayed, reuse>>

\* A revoked grant may have nothing left to present: it rests rather than
\* deadlocks.
Rest == revoked /\ UNCHANGED vars

Next ==
    \/ \E c \in Codes : InsertAuthorizationCode(c) \/ CodeExpires(c) \/ PurgeExpiredAuthorizationCodes(c)
    \/ \E t \in TokenIds : GraceEnds(t)
    \/ \E r \in Requests :
           \/ \E c \in Codes : FindAuthorizationCode(r, c)
           \/ \E t \in TokenIds : FindToken(r, t)
           \/ ExchangeCode(r)
           \/ Refresh(r)
    \/ RevokeGrant
    \/ Rest

Spec == Init /\ [][Next]_vars

\* Bounds the tokens TLC explores.
TokenBound == Len(tokens) <= MaxTokens

----
\* Safety

\* Rule 3: no code yields tokens twice, even to concurrent requests.
CodeSingleUse == \A c \in Codes : redeemed[c] <= 1

\* Rule 3: an expired code yields no tokens.
CodeUnexpired == ~lateRedeem

\* Rule 3: once a replay finds a retained used code, no token issued from it, or
\* rotated from one, stays live.
ReplayRevokesIssued ==
    \A c \in Codes : replayed[c] => \A t \in TokenIds : tokens[t].lineage = c => tokens[t].revoked

\* Rule 5: once a refresh token is reused, no token of the grant stays live.
ReuseRevokesGrant == reuse => \A t \in TokenIds : tokens[t].revoked

\* Rule 12: a revoked grant has no live token, so it never yields a new one,
\* whatever requests were in flight when it was revoked.
RevokedGrantIssuesNothing == revoked => \A t \in TokenIds : tokens[t].revoked

\* Rule 5, grace window: outside its grace window, a lineage has at most one
\* refresh token the endpoint accepts, so two clients cannot both keep one;
\* inside it, only the token used last is accepted again.
OneLiveRefreshPerLineage ==
    \A f \in Codes, inGrace \in BOOLEAN :
        Cardinality({t \in TokenIds : tokens[t].lineage = f /\ Accepts(t) /\ tokens[t].grace = inGrace}) <= 1
====
