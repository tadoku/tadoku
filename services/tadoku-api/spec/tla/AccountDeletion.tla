---- MODULE AccountDeletion ----
\* Filing and running an account deletion for one user, against the requests
\* that compete for the same accounts and users rows.
\*
\* Sources:
\*   services/tadoku-api/app/api/account_deletion.go
\*   services/tadoku-api/app/api/identity_account_deletion.go
\*   services/tadoku-api/app/api/authz.go
\*   services/tadoku-api/app/tenantlifecycle/development_accounts.go
\*   services/tadoku-api/cmd/tadoku-tenant/grant_admin.go (tadoku-tenant grant-admin)
\*   services/tadoku-api/app/worker/account_deletion.go
\*   services/tadoku-api/app/worker/runtime.go
\*   services/tadoku-api/features/profile/profile_service.go
\*   services/tadoku-api/features/identity/identity_service.go
\*   services/tadoku-api/features/identity/identity_settings_service.go
\*   services/tadoku-api/features/identity/identity_deletion_service.go
\*   services/tadoku-api/features/identity/identity_deletion_repository.go
\*   services/tadoku-api/features/identity/identity_repository.go (CreateSession's row count)
\*   services/tadoku-api/features/identity/identity_recovery_service.go
\*   services/tadoku-api/features/profile/profile_repository.go
\*   services/tadoku-api/app/api/identity.go (sign-in outside a transaction)
\*   services/tadoku-api/app/api/identity_settings.go (the settings transaction)
\*   services/tadoku-api/app/worker/application.go (one execution, MaxAttempts and Replay)
\*   services/tadoku-api/app/worker/dispatch.go (a refusal is a permanent failure)
\*   services/tadoku-api/sql/jobqueue/jobqueue.sql
\*   services/tadoku-api/migrations/0052_identity_v2.up.sql (sessions reference users)
\*   services/tadoku-api/features/authz/authz_service.go
\*   services/tadoku-api/features/authz/roles.go
\*   services/tadoku-api/sql/identity/identity.sql
\*   services/tadoku-api/sql/profile/profile.sql
\*   docs/docs/architecture/authorization.md (granting an administrator, refused for a banned user)
\*   scripts/dev/seed-db.sh (seed_admin)
\*
\* Each step is one SQL statement, named after its query or function in its
\* comment, except that a transaction's statements and Go checks that run while
\* it holds the users row lock are merged into one step: every competing writer
\* takes that row first. A transaction's writes become visible when it commits, and an
\* abort releases its row locks. A statement that locks an accounts row with
\* "for update of a" judges the users row from the snapshot taken when the
\* statement started, before it waited for the lock; PostgreSQL rechecks only
\* rows it locks. The delete job runs at least once: its commit and its job
\* acknowledgement are separate, it retries, can end failed, and an operator
\* replays it. MaxFailures bounds its transient failures, and it runs one
\* execution at a time; concurrent duplicate runs are JobQueue.tla's concern.
\* The self-service filing's settings-session prefix is folded into its first
\* steps. Completing a password recovery creates its session while it holds the
\* account row, so it inserts nothing after the lock; it is not modelled.
\* Requesting one, LockRecoveryAccount, has CreateSession's gap: it can store a
\* recovery token after the lock, which the delete job removes and which no
\* completion accepts, since completing takes the account row with a fresh
\* snapshot. It is not modelled either. The ban
\* stands for every writer that locks only the users row, such as log, contest
\* and attachment writes through profile.LockUser.
\* A later request's FindSession is one statement that reads the latest
\* committed state, so a session stored after the lock never authenticates;
\* the HTTP end-to-end cases check that, not this model.
EXTENDS Naturals

CONSTANTS MaxAttempts, MaxFailures

None == "none"
Filers == {"self", "admin"}
Procs == Filers \cup {"login", "settings", "role", "grant", "worker"}

VARIABLES
    locked,      \* users.deletion_locked_at is set
    deleted,     \* users.deleted_at is set
    account,     \* the accounts row exists
    session,     \* a sessions row exists; a user with an account starts signed in
    admin,       \* the admin relationship exists
    banned,      \* the banned relationship exists
    job,         \* the account.delete.v1 job: none, pending, running, done or failed
    attempts,    \* attempts of the current job row
    failures,    \* transient delete job failures so far
    lockA,       \* who holds the accounts row lock
    lockU,       \* who holds the users row lock
    pc,          \* each process's next step
    snap,        \* what a waiting statement's snapshot said about the users row
    sessionAfterLock, \* a session row was inserted while the user was locked
    writeAfterLock    \* a user write committed while the user was locked

vars == <<locked, deleted, account, session, admin, banned, job, attempts, failures,
          lockA, lockU, pc, snap, sessionAfterLock, writeAfterLock>>

Usable == account /\ ~locked /\ ~deleted

TypeOK ==
    /\ locked \in BOOLEAN /\ deleted \in BOOLEAN /\ account \in BOOLEAN /\ session \in BOOLEAN
    /\ admin \in BOOLEAN /\ banned \in BOOLEAN
    /\ job \in {"none", "pending", "running", "done", "failed"}
    /\ attempts \in 0..MaxAttempts /\ failures \in 0..MaxFailures
    /\ lockA \in Procs \cup {None} /\ lockU \in Procs \cup {None}
    /\ snap \in [Procs -> BOOLEAN]

Init ==
    /\ locked = FALSE /\ deleted = FALSE /\ account \in BOOLEAN /\ session = account
    /\ admin \in BOOLEAN /\ banned \in BOOLEAN /\ ~(admin /\ banned)
    /\ job = "none" /\ attempts = 0 /\ failures = 0
    /\ lockA = None /\ lockU = None
    /\ pc = [p \in Procs |-> IF p = "worker" THEN "idle" ELSE "start"]
    /\ snap = [p \in Procs |-> FALSE]
    /\ sessionAfterLock = FALSE /\ writeAfterLock = FALSE

Goto(p, step) == pc' = [pc EXCEPT ![p] = step]

\* End a transaction: release its locks. Its buffered writes are applied by the caller.
Finish(p, step) ==
    /\ Goto(p, step)
    /\ lockA' = IF lockA = p THEN None ELSE lockA
    /\ lockU' = IF lockU = p THEN None ELSE lockU

\* Take a statement snapshot of whether the users row passes the account guard.
Snapshot(p, from, next) ==
    /\ pc[p] = from
    /\ snap' = [snap EXCEPT ![p] = ~locked /\ ~deleted]
    /\ Goto(p, next)
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, job, attempts, failures,
                   lockA, lockU, sessionAfterLock, writeAfterLock>>

Unchanged == UNCHANGED <<locked, deleted, account, session, admin, banned, job, attempts, failures,
                         snap, sessionAfterLock, writeAfterLock>>

----
\* fileAccountDeletion, for a self-service or an admin request.

\* LockAccountForRequest locks the accounts row when its snapshot shows a deletable user.
FileLockAccount(p) ==
    /\ pc[p] = "lockAccount"
    /\ IF snap[p] /\ account
       THEN lockA = None /\ lockA' = p /\ Goto(p, "deletionState") /\ UNCHANGED lockU
       ELSE Goto(p, "deletionState") /\ UNCHANGED <<lockA, lockU>>
    /\ Unchanged

\* LockForDeletion reads the committed state, then locks the users row and reads it again.
FileDeletionState(p) ==
    /\ pc[p] = "deletionState"
    /\ IF locked \/ deleted THEN Finish(p, "done") ELSE Goto(p, "lockUser") /\ UNCHANGED <<lockA, lockU>>
    /\ Unchanged

FileLockUser(p) ==
    /\ pc[p] = "lockUser"
    /\ lockU = None
    /\ IF locked \/ deleted
       THEN Finish(p, "done")
       ELSE lockU' = p /\ Goto(p, "roles") /\ UNCHANGED lockA
    /\ Unchanged

\* UserRoles: an admin can't be deleted, and a banned user can't delete themselves.
\* A user without an account row can't be filed: ConfirmAccount refuses it on the
\* admin path, and the self-service path needs a session.
\* MarkDeletionLocked, ClearUserIdempotencyKeys, the audit event and the enqueue
\* commit together. The logs' keys are not part of this model.
FileCommit(p) ==
    /\ pc[p] = "roles"
    /\ IF admin \/ (banned /\ p = "self") \/ ~account
       THEN Finish(p, "done") /\ UNCHANGED <<locked, job, attempts>>
       ELSE /\ Finish(p, "done")
            /\ locked' = TRUE
            /\ job' = "pending"
            /\ attempts' = 0
    /\ UNCHANGED <<deleted, account, session, admin, banned, failures, snap, sessionAfterLock, writeAfterLock>>

File(p) == Snapshot(p, "start", "lockAccount") \/ FileLockAccount(p) \/ FileDeletionState(p) \/ FileLockUser(p) \/ FileCommit(p)

----
\* Login: FindCredentials, then CreateSession. CreateSession is one statement
\* that locks the accounts row and then, for the sessions foreign key, takes a
\* key-share lock on the users row while it still holds the accounts row. That
\* key-share lock waits for "for update" holders of the users row. It would not
\* wait for the settings write's plain update, but the settings write only
\* updates while it holds the accounts row, so that case cannot arise here. When
\* CreateSession inserts a row, login reports success.

LoginCredentials ==
    /\ pc["login"] = "start"
    /\ IF Usable THEN Goto("login", "createSession") ELSE Goto("login", "done")
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, job, attempts, failures,
                   lockA, lockU, snap, sessionAfterLock, writeAfterLock>>

LoginLockAccount ==
    /\ pc["login"] = "lockAccount"
    /\ lockA = None
    /\ IF account /\ snap["login"]
       THEN lockA' = "login" /\ Goto("login", "insertSession")
       ELSE Goto("login", "done") /\ UNCHANGED lockA
    /\ UNCHANGED lockU
    /\ Unchanged

LoginInsert ==
    /\ pc["login"] = "insertSession"
    /\ lockU = None
    /\ session' = TRUE
    /\ sessionAfterLock' = (sessionAfterLock \/ locked)
    /\ Finish("login", "done")
    /\ UNCHANGED <<locked, deleted, account, admin, banned, job, attempts, failures,
                   snap, writeAfterLock>>

Login ==
    \/ LoginCredentials
    \/ Snapshot("login", "createSession", "lockAccount")
    \/ LoginLockAccount
    \/ LoginInsert

----
\* A settings write (lockSettingsSession, then the write): FindSession,
\* LockAccount, FindSession again, then UpdateDisplayName on the users row.

SettingsSession ==
    /\ pc["settings"] = "start"
    /\ IF session /\ Usable THEN Goto("settings", "snapshot") ELSE Goto("settings", "done")
    /\ UNCHANGED <<lockA, lockU>>
    /\ Unchanged

SettingsLockAccount ==
    /\ pc["settings"] = "lockAccount"
    /\ IF snap["settings"] /\ account
       THEN lockA = None /\ lockA' = "settings" /\ Goto("settings", "recheck")
       ELSE Goto("settings", "done") /\ UNCHANGED lockA
    /\ UNCHANGED lockU
    /\ Unchanged

\* The session is looked up again after the account lock, from a new snapshot.
SettingsRecheck ==
    /\ pc["settings"] = "recheck"
    /\ IF session /\ Usable
       THEN Goto("settings", "update") /\ UNCHANGED <<lockA, lockU>>
       ELSE Finish("settings", "done")
    /\ Unchanged

SettingsUpdate ==
    /\ pc["settings"] = "update"
    /\ lockU = None
    /\ lockU' = "settings"
    /\ Goto("settings", "commit")
    /\ UNCHANGED lockA
    /\ Unchanged

SettingsCommit ==
    /\ pc["settings"] = "commit"
    /\ Finish("settings", "done")
    /\ writeAfterLock' = (writeAfterLock \/ locked)
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, job, attempts, failures, snap,
                   sessionAfterLock>>

Settings ==
    \/ SettingsSession
    \/ Snapshot("settings", "snapshot", "lockAccount")
    \/ SettingsLockAccount
    \/ SettingsRecheck
    \/ SettingsUpdate
    \/ SettingsCommit

----
\* UpdateRole bans the user: LockUser, refuse an admin, then SetBanned.

RoleLockUser ==
    /\ pc["role"] = "start"
    /\ lockU = None
    /\ IF locked \/ deleted
       THEN Goto("role", "done") /\ UNCHANGED lockU
       ELSE lockU' = "role" /\ Goto("role", "commit")
    /\ UNCHANGED lockA
    /\ Unchanged

RoleCommit ==
    /\ pc["role"] = "commit"
    /\ Finish("role", "done")
    /\ banned' = (banned \/ ~admin)
    /\ writeAfterLock' = (writeAfterLock \/ locked)
    /\ UNCHANGED <<locked, deleted, account, session, admin, job, attempts, failures, snap,
                   sessionAfterLock>>

Role == RoleLockUser \/ RoleCommit

\* The operator SQL, SeedDevelopmentAccounts and tadoku-tenant grant-admin
\* (GrantAdmin) lock the users row, grant nothing to a user being deleted and
\* insert nothing for a banned user. The development seed (seed_admin in
\* scripts/dev/seed-db.sh) takes the same lock and refuses a banned or deleted
\* user too.
GrantLockUser ==
    /\ pc["grant"] = "start"
    /\ lockU = None
    /\ IF locked \/ deleted
       THEN Goto("grant", "done") /\ UNCHANGED lockU
       ELSE lockU' = "grant" /\ Goto("grant", "commit")
    /\ UNCHANGED lockA
    /\ Unchanged

GrantCommit ==
    /\ pc["grant"] = "commit"
    /\ Finish("grant", "done")
    /\ admin' = (admin \/ ~banned)
    /\ writeAfterLock' = (writeAfterLock \/ locked)
    /\ UNCHANGED <<locked, deleted, account, session, banned, job, attempts, failures, snap,
                   sessionAfterLock>>

Grant == GrantLockUser \/ GrantCommit

----
\* The worker's deleteAccount: LockAccountForDeletion, Tombstone, removeAccountData
\* and commit, then the job runtime's separate Complete.

WorkerClaim ==
    /\ pc["worker"] = "idle"
    /\ job = "pending"
    /\ job' = "running"
    /\ attempts' = attempts + 1
    /\ Goto("worker", "lockAccount")
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, failures, lockA, lockU, snap,
                   sessionAfterLock, writeAfterLock>>

WorkerLockAccount ==
    /\ pc["worker"] = "lockAccount"
    /\ IF account
       THEN lockA = None /\ lockA' = "worker"
       ELSE UNCHANGED lockA
    /\ Goto("worker", "lockUser")
    /\ UNCHANGED lockU
    /\ Unchanged

\* Tombstone: a deleted user is a no-op success, and an unlocked user is rejected.
\* A job exists only once filing has locked the user, so the rejection is
\* unreachable here; it guards jobs enqueued some other way.
WorkerLockUser ==
    /\ pc["worker"] = "lockUser"
    /\ lockU = None
    /\ CASE deleted -> Finish("worker", "ack") /\ UNCHANGED job
         [] ~locked -> Finish("worker", "idle") /\ job' = "failed"
         [] OTHER -> lockU' = "worker" /\ Goto("worker", "commit") /\ UNCHANGED <<lockA, job>>
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, attempts, failures, snap,
                   sessionAfterLock, writeAfterLock>>

WorkerCommit ==
    /\ pc["worker"] = "commit"
    /\ Finish("worker", "ack")
    /\ deleted' = TRUE
    /\ account' = FALSE
    /\ session' = FALSE
    /\ admin' = FALSE
    /\ banned' = FALSE
    /\ UNCHANGED <<locked, job, attempts, failures, snap, sessionAfterLock, writeAfterLock>>

\* The job runtime records success in its own transaction.
WorkerAck ==
    /\ pc["worker"] = "ack"
    /\ job' = "done"
    /\ Goto("worker", "idle")
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, attempts, failures, lockA, lockU, snap,
                   sessionAfterLock, writeAfterLock>>

\* A transient failure: before the commit it rolls the attempt back, and after
\* it the acknowledgement is lost. Either way the job retries, or fails once
\* attempts run out.
WorkerFails ==
    /\ pc["worker"] \in {"lockAccount", "lockUser", "commit", "ack"}
    /\ failures < MaxFailures
    /\ failures' = failures + 1
    /\ job' = IF attempts >= MaxAttempts THEN "failed" ELSE "pending"
    /\ Finish("worker", "idle")
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, attempts, snap,
                   sessionAfterLock, writeAfterLock>>

Worker == WorkerClaim \/ WorkerLockAccount \/ WorkerLockUser \/ WorkerCommit \/ WorkerAck

\* An admin fixes the cause and replays the failed job as a new job row, even
\* when the deletion had already committed before the failure.
OperatorReplay ==
    /\ job = "failed"
    /\ job' = "pending"
    /\ attempts' = 0
    /\ UNCHANGED <<locked, deleted, account, session, admin, banned, failures, lockA, lockU, pc, snap,
                   sessionAfterLock, writeAfterLock>>

\* Every request has finished and no delete job is waiting.
Done ==
    /\ \A p \in Procs \ {"worker"} : pc[p] = "done"
    /\ pc["worker"] = "idle"
    /\ job \in {"none", "done"}
    /\ UNCHANGED vars

Next ==
    \/ \E p \in Filers : File(p)
    \/ Login \/ Settings \/ Role \/ Grant
    \/ Worker \/ WorkerFails \/ OperatorReplay
    \/ Done

Fairness ==
    /\ \A p \in Filers : WF_vars(File(p))
    /\ WF_vars(Login) /\ WF_vars(Settings) /\ WF_vars(Role) /\ WF_vars(Grant)
    /\ WF_vars(Worker)
    /\ WF_vars(OperatorReplay)

Spec == Init /\ [][Next]_vars /\ Fairness

----
\* Safety

TombstoneRequiresLock == deleted => locked

\* Filing refuses an admin, and granting refuses a locked user, both under the users row lock.
LockedNeverAdmin == locked => ~admin

DeletedHasNoAccount == deleted => ~account /\ ~session

\* A locked user always has a delete job an operator can see.
LockedHasVisibleJob == (locked /\ ~deleted) => job \in {"pending", "running", "failed"}

\* No settings write, ban or administrator grant commits after the deletion lock.
NoWriteAfterLock == ~writeAfterLock

\* A ban refuses an admin and a grant refuses a banned user, both under the users row lock.
RolesExclusive == ~(admin /\ banned)

\* Liveness: a locked user is eventually deleted, given that an admin replays a failed job.
DeletionCompletes == locked ~> deleted

\* Known gap, checked by a manual configuration.

\* CreateSession can insert a session after the lock commits, because it judges the
\* users row from its snapshot, and login then reports success. Every later
\* request treats that session as a guest.
NoSessionAfterLock == ~sessionAfterLock
====
