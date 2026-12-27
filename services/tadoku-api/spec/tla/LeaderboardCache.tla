---- MODULE LeaderboardCache ----
\* The Valkey cache of an unfiltered leaderboard: requests that serve the
\* cached board only when it was built from the board's current
\* leaderboard_versions version, and rebuild it from PostgreSQL otherwise.
\*
\* Sources:
\*   services/tadoku-api/features/leaderboard/leaderboard_cache.go
\*   services/tadoku-api/features/leaderboard/leaderboard_service.go
\*   services/tadoku-api/features/leaderboard/leaderboard_repository.go
\*   services/tadoku-api/sql/leaderboard/leaderboard.sql
\*   services/tadoku-api/migrations/0076_leaderboard_versions.up.sql
\*   services/tadoku-api/migrations/0107_leaderboard_versions_contest_log_copies.up.sql
\*   services/tadoku-api/features/contests/contests_service.go (ContestEnd)
\*   services/tadoku-api/features/leaderboard/facets_cache.go
\*   services/tadoku-api/sql/profile/profile.sql (LockUser)
\*   services/tadoku-api/app/tenantlifecycle/lifecycle.go (Teardown)
\*   k8s/dev/base/data/cache.yaml (allkeys-lru, no persistence)
\*
\* The version triggers raise the board's version in the transaction of every
\* write that changes it, so a write is one step that changes the board and
\* raises its version: version v is the board after v writes. The triggers pick
\* the boards to raise by reading other rows when the write commits, before
\* they take the tenant's lock, so a write is one step only while the writers
\* of a user's logs, contest_logs, registrations and users row exclude each
\* other; the application's writers do, through LockUser. Versions never go
\* backwards: recreating a deleted test tenant, which restarts them, is out of
\* scope. Version 0 is the board before its first raise. The model's version 0
\* board is empty, which Valkey stores as an absent sorted set, so a lost set
\* reads as version 0. Every other board, and a truncated set, has the same
\* size: the worst case for the size check.
\*
\* Each reader is one process, serving one request at a time. A request reads
\* the board's version (BoardVersion, one statement), then serves the board the
\* process remembered for that version, or runs boardScript, which returns the
\* board only when the ":last_updated" marker names that version, the set's
\* size and the four-decimal score format. The model assumes one format.
\* Earlier markers miss on read but still guard against an older publication.
\* The process remembers the board. Pages and contest entries are cut from
\* the board. Only the production tenant's boards are remembered, and its
\* versions never go backwards. On a miss it loads the board (one statement
\* that sees the writes committed when it starts; ContestEnd is folded into
\* it) and runs rebuildScript, which publishes the board under the version the
\* request read unless the marker names a later version. Reading the version
\* before the board is what keeps a published board at least as new as the
\* version its marker names. The process remembers a board it published, unless
\* Valkey answers with an error. Each Lua script is one atomic step that keeps
\* the writes it made before an error. rebuildScript deletes the marker and the
\* set before it adds the scores, and only a NaN score fails after the DELs,
\* leaving a truncated set without a marker. Any Valkey error sends a request
\* to PostgreSQL, which changes no cache state. Filtered boards only read
\* PostgreSQL. Each process keeps filter counts for a minute under the board's
\* version, so they may lag a write by design. Neither is modelled.
\*
\* Faults lists what may go wrong in Valkey, and MaxFaults bounds how often:
\* eviction of one key ("data" or "marker"), since allkeys-lru evicts keys one
\* at a time, a "restart" without persistence that drops every key, a
\* "truncate", or an "error" that ends a request's Valkey step.
EXTENDS Integers, FiniteSets

CONSTANTS Readers, MaxWrites, Faults, MaxFaults

Versions == 0..MaxWrites
Truncated == -1
NoMarker == <<>>
NoMemo == <<>>

\* A set's size as far as the marker can tell boards apart.
Size(v) == IF v = 0 THEN 0 ELSE 1

VARIABLES
    pg,             \* the board's version in PostgreSQL: committed writes
    data,           \* the version the sorted set holds; 0 when absent
    marker,         \* the ":last_updated" marker as <<version, size>>, or NoMarker
    faults,         \* Valkey faults so far
    req,            \* each request: its next step, the version it read and the board it loaded
    memo,           \* each process: the board it remembers as <<version, board>>, or NoMemo
    staleServe      \* a request served a board older than the version it read

vars == <<pg, data, marker, faults, req, memo, staleServe>>
ReqIdle == [pc |-> "idle", version |-> 0, load |-> 0]

TypeOK ==
    /\ pg \in Versions
    /\ data \in Versions \cup {Truncated}
    /\ marker \in {NoMarker} \cup (Versions \X {0, 1})
    /\ faults \in 0..MaxFaults
    /\ Faults \subseteq {"data", "marker", "restart", "truncate", "error"}
    /\ \A r \in Readers : req[r].pc \in {"idle", "page", "load", "rebuild"}
    /\ \A r \in Readers : memo[r] \in {NoMemo} \cup (Versions \X (Versions \cup {Truncated}))
    /\ staleServe \in BOOLEAN

Init ==
    /\ pg = 0
    /\ data = 0
    /\ marker = NoMarker
    /\ faults = 0
    /\ req = [r \in Readers |-> ReqIdle]
    /\ memo = [r \in Readers |-> NoMemo]
    /\ staleServe = FALSE

Set(r, rec) == req' = [req EXCEPT ![r] = rec]

\* rebuildScript may publish under version: no marker names a later one.
MayPublish(version) == IF marker = NoMarker THEN TRUE ELSE marker[1] <= version

----
\* A write to a leaderboard input commits with its version raise.
Write ==
    /\ pg < MaxWrites
    /\ pg' = pg + 1
    /\ UNCHANGED <<data, marker, faults, req, memo, staleServe>>

----
\* Service.fetch for an unfiltered board.

\* BoardVersion.
BoardVersion(r) ==
    /\ req[r].pc = "idle"
    /\ Set(r, [ReqIdle EXCEPT !.pc = "page", !.version = pg])
    /\ UNCHANGED <<pg, data, marker, faults, memo, staleServe>>

\* fetchBoard: the process serves the board it remembers for the version, or
\* boardScript serves the board and the process remembers it, or reports a miss.
PageScript(r) ==
    /\ req[r].pc = "page"
    /\ IF memo[r] # NoMemo /\ memo[r][1] = req[r].version
       THEN /\ Set(r, ReqIdle)
            /\ staleServe' = (staleServe \/ memo[r][2] < req[r].version)
            /\ UNCHANGED memo
       ELSE IF marker = <<req[r].version, Size(data)>>
       THEN /\ Set(r, ReqIdle)
            /\ staleServe' = (staleServe \/ data < req[r].version)
            /\ memo' = [memo EXCEPT ![r] = <<req[r].version, data>>]
       ELSE /\ Set(r, [req[r] EXCEPT !.pc = "load"])
            /\ UNCHANGED <<staleServe, memo>>
    /\ UNCHANGED <<pg, data, marker, faults>>

\* ContestLeaderboard, YearlyLeaderboard or GlobalLeaderboard. Filtered boards
\* never touch the cache: they read PostgreSQL on every request.
Load(r) ==
    /\ req[r].pc = "load"
    /\ Set(r, [req[r] EXCEPT !.pc = "rebuild", !.load = pg])
    /\ UNCHANGED <<pg, data, marker, faults, memo, staleServe>>

\* rebuildScript. The request serves its PostgreSQL board either way, and the
\* process remembers a board it published.
RebuildScript(r) ==
    /\ req[r].pc = "rebuild"
    /\ IF MayPublish(req[r].version)
       THEN /\ data' = req[r].load
            /\ marker' = <<req[r].version, Size(req[r].load)>>
            /\ memo' = [memo EXCEPT ![r] = <<req[r].version, req[r].load>>]
       ELSE UNCHANGED <<data, marker, memo>>
    /\ Set(r, ReqIdle)
    /\ UNCHANGED <<pg, faults, staleServe>>

\* A NaN score stops rebuildScript after its DELs and some chunks.
RebuildScriptTruncates(r) ==
    /\ req[r].pc = "rebuild"
    /\ "truncate" \in Faults
    /\ faults < MaxFaults
    /\ MayPublish(req[r].version)
    /\ faults' = faults + 1
    /\ data' = Truncated
    /\ marker' = NoMarker
    /\ Set(r, ReqIdle)
    /\ UNCHANGED <<pg, memo, staleServe>>

\* A Valkey error or timeout: the request reads PostgreSQL instead. A rebuild
\* may error after its script applied: the board is published, but the process
\* does not remember it.
ValkeyError(r) ==
    /\ req[r].pc \in {"page", "rebuild"}
    /\ "error" \in Faults
    /\ faults < MaxFaults
    /\ faults' = faults + 1
    /\ \/ UNCHANGED <<data, marker>>
       \/ /\ req[r].pc = "rebuild"
          /\ MayPublish(req[r].version)
          /\ data' = req[r].load
          /\ marker' = <<req[r].version, Size(req[r].load)>>
    /\ Set(r, ReqIdle)
    /\ UNCHANGED <<pg, memo, staleServe>>

Request(r) == BoardVersion(r) \/ PageScript(r) \/ Load(r) \/ RebuildScript(r)

----
\* Valkey loses keys: allkeys-lru evicting one key, or a restart without
\* persistence dropping every key.

Evict(part) ==
    /\ part \in Faults
    /\ faults < MaxFaults
    /\ faults' = faults + 1
    /\ data' = IF part = "data" THEN 0 ELSE data
    /\ marker' = IF part = "marker" THEN NoMarker ELSE marker
    /\ UNCHANGED <<pg, req, memo, staleServe>>

Restart ==
    /\ "restart" \in Faults
    /\ faults < MaxFaults
    /\ faults' = faults + 1
    /\ data' = 0
    /\ marker' = NoMarker
    /\ UNCHANGED <<pg, req, memo, staleServe>>

Next ==
    \/ Write
    \/ \E r \in Readers : Request(r) \/ RebuildScriptTruncates(r) \/ ValkeyError(r)
    \/ \E part \in {"data", "marker"} : Evict(part)
    \/ Restart

\* Readers keep sending requests. Writes and faults are never forced.
Fairness == \A r \in Readers : WF_vars(Request(r))

Spec == Init /\ [][Next]_vars /\ Fairness

----
\* Safety

\* A request never serves a board older than the version it read before the
\* page, so it sees every write committed before that read.
FreshOnServe == ~staleServe

\* A marker that matches its set names a version no newer than the board the
\* set holds, and never a truncated set.
PublishedFresh == (marker # NoMarker /\ marker[2] = Size(data)) => data >= marker[1]

\* While Valkey keeps the marker, a rebuild never replaces it with an older
\* version.
NoRegress == [][(marker # NoMarker /\ marker' # NoMarker) => marker'[1] >= marker[1]]_vars

\* Liveness: once writes stop, each process comes to serve the PostgreSQL
\* board without loading it: it remembers the board, or the cache holds it
\* under its version. A process that remembers the board no longer refills a
\* cache that lost it; the next process that misses does.
Converges == <>[](\A r \in Readers :
    memo[r] = <<pg, pg>> \/ (marker = <<pg, Size(pg)>> /\ data = pg))
====
