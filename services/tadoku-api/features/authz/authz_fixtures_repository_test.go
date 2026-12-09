package authz

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

const maxDepthError = "permission check exceeded the maximum depth"

const (
	siteType    permissions.ObjectType = "site"
	groupType   permissions.ObjectType = "group"
	contestType permissions.ObjectType = "contest"
	logType     permissions.ObjectType = "log"
)

const siteRoot = "root"

var (
	sites = permissions.MustDefine(
		siteType,
		permissions.Relations{
			"admins": {permissions.Users},
			"banned": {permissions.Users},
		},
		permissions.Permits{"admin": permissions.Related("admins")},
	)
	groups = permissions.MustDefine(
		groupType,
		permissions.Relations{"members": {permissions.Users, permissions.SetOf(groupType, "members")}},
		nil,
	)
	contests = permissions.MustDefine(
		contestType,
		permissions.Relations{
			"owners":     {permissions.Users},
			"moderators": {permissions.Users, permissions.SetOf(groupType, "members")},
		},
		permissions.Permits{
			"edit": permissions.AnyOf(
				permissions.Related("owners"),
				permissions.PermitOn(siteType, siteRoot, "admin"),
			),
			"moderate": permissions.AnyOf(permissions.Allowed("edit"), permissions.Related("moderators")),
		},
	)
	logs = permissions.MustDefine(
		logType,
		permissions.Relations{"contests": {permissions.ObjectOf(contestType)}},
		permissions.Permits{"hide": permissions.AnyOf(
			permissions.PermitOn(siteType, siteRoot, "admin"),
			permissions.Via("contests", "moderate"),
		)},
	)
	testModel = mustModel(sites, groups, contests, logs)
	siteAdmin = sites.MustPermit("admin").On(siteRoot)

	siteAdmins       = sites.MustUserRelation("admins")
	siteBans         = sites.MustUserRelation("banned")
	editPermit       = contests.MustPermit("edit")
	moderatePermit   = contests.MustPermit("moderate")
	hidePermit       = logs.MustPermit("hide")
	ownersRelation   = contests.MustUserRelation("owners")
	moderatorUsers   = contests.MustUserRelation("moderators")
	moderatorGroups  = contests.MustSetRelation("moderators")
	memberUsers      = groups.MustUserRelation("members")
	memberGroups     = groups.MustSetRelation("members")
	contestsRelation = logs.MustObjectRelation("contests")
)

func mustModel(namespaces ...permissions.Namespace) permissions.Model {
	model, err := permissions.NewModel(namespaces...)
	if err != nil {
		panic(err)
	}
	return model
}

func siteAdminRelationship(userID uuid.UUID) permissions.Relationship {
	return siteAdmins.On(siteRoot, userID)
}

func siteBanRelationship(userID uuid.UUID) permissions.Relationship {
	return siteBans.On(siteRoot, userID)
}

func editContest(contestID uuid.UUID) permissions.Check {
	return editPermit.On(contestID.String())
}

func moderateContest(contestID uuid.UUID) permissions.Check {
	return moderatePermit.On(contestID.String())
}

func hideLog(logID uuid.UUID) permissions.Check {
	return hidePermit.On(logID.String())
}

func contestOwner(contestID, userID uuid.UUID) permissions.Relationship {
	return ownersRelation.On(contestID.String(), userID)
}

func contestModerator(contestID, userID uuid.UUID) permissions.Relationship {
	return moderatorUsers.On(contestID.String(), userID)
}

func groupMember(groupID, userID uuid.UUID) permissions.Relationship {
	return memberUsers.On(groupID.String(), userID)
}

func contestModeratorGroup(contestID, groupID uuid.UUID) permissions.Relationship {
	return moderatorGroups.On(contestID.String(), groupID.String())
}

func subgroup(groupID, memberGroupID uuid.UUID) permissions.Relationship {
	return memberGroups.On(groupID.String(), memberGroupID.String())
}

func logCountsFor(logID, contestID uuid.UUID) permissions.Relationship {
	return contestsRelation.On(logID.String(), contestID.String())
}

func newTestDatabase(t *testing.T) *testpostgres.Database {
	t.Helper()

	db, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return db
}

func productionContext(t *testing.T) context.Context {
	t.Helper()

	return tenant.WithKey(t.Context(), tenant.Production())
}

func registerTestTenant(t *testing.T, db *testpostgres.Database, raw string) context.Context {
	t.Helper()

	key, err := tenant.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(t.Context(), `insert into tenants (key, kind) values ($1, 'test')`, key.String())
	if err != nil {
		t.Fatal(err)
	}
	return tenant.WithKey(t.Context(), key)
}

func closedPool(t *testing.T, db *testpostgres.Database) *pgxpool.Pool {
	t.Helper()

	pool, err := pgxpool.NewWithConfig(t.Context(), db.AppPool.Config())
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	return pool
}

// tb is a *testing.T or, inside a property, a *rapid.T, without coupling deterministic fixtures to rapid.
type tb interface {
	Context() context.Context
	Helper()
	Error(args ...any)
	Errorf(format string, args ...any)
	Fail()
	FailNow()
	Failed() bool
	Fatal(args ...any)
	Fatalf(format string, args ...any)
	Log(args ...any)
	Logf(format string, args ...any)
	Skip(args ...any)
	SkipNow()
	Skipf(format string, args ...any)
}

// signedIn signs in a guest for uuid.Nil, admitted by the baseline ban policy.
func signedIn(ctx context.Context, userID uuid.UUID) context.Context {
	ctx = permissions.WithBanState(ctx, permissions.NotBanned())
	return requestidentity.WithUser(ctx, &requestidentity.User{Actor: requestidentity.Account(userID)})
}

func grantAll(
	t tb,
	ctx context.Context,
	writer *permissions.Relationships,
	relationships ...permissions.Relationship,
) {
	t.Helper()

	if err := writer.Grant(ctx, relationships...); err != nil {
		t.Fatalf("grant %q: %v", rows(relationships), err)
	}
}

// storedRelationships reads one tenant's rows through the owner pool as object#relation@subject#subject_relation.
func storedRelationships(t tb, db *testpostgres.Database, key string) []string {
	t.Helper()

	rows, err := db.Pool.Query(t.Context(), `select object_type || ':' || object_id || '#' || relation || '@'
		|| subject_type || ':' || subject_id || '#' || subject_relation
		from permission_relationships
		where tenant = $1
		order by 1`,
		key,
	)
	if err != nil {
		t.Fatal(err)
	}

	stored, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	return stored
}

// clearRelationships deletes one tenant's rows through the owner pool.
func clearRelationships(t tb, db *testpostgres.Database, key string) {
	t.Helper()

	if _, err := db.Pool.Exec(t.Context(), `delete from permission_relationships where tenant = $1`, key); err != nil {
		t.Fatal(err)
	}
}

var errStorage = errors.New("injected storage failure")

type statementLog struct {
	mu         sync.Mutex
	statements []string
	// onBatchEnd runs once a batch's results are read, before the query call returns.
	onBatchEnd func()
	failAt     int
	failed     bool
}

func (l *statementLog) record(sql string) {
	if !strings.Contains(sql, "permission_relationships") {
		return
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	l.statements = append(l.statements, sql)
}

func (l *statementLog) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	l.record(data.SQL)
	return ctx
}

func (l *statementLog) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func (l *statementLog) TraceBatchStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceBatchStartData) context.Context {
	return ctx
}

func (l *statementLog) TraceBatchQuery(_ context.Context, _ *pgx.Conn, data pgx.TraceBatchQueryData) {
	l.record(data.SQL)
}

func (l *statementLog) TraceBatchEnd(context.Context, *pgx.Conn, pgx.TraceBatchEndData) {
	if l.onBatchEnd != nil {
		l.onBatchEnd()
	}
}

// failAcquisition makes the nth pool acquisition from now fail with errStorage before its statement is sent. Zero
// makes none fail.
func (l *statementLog) failAcquisition(n int) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.failAt, l.failed = n, false
}

// acquisitionFailed reports whether the acquisition chosen by the last failAcquisition failed.
func (l *statementLog) acquisitionFailed() bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.failed
}

func (l *statementLog) prepareConn(context.Context, *pgx.Conn) (bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.failAt == 0 {
		return true, nil
	}
	l.failAt--
	if l.failAt > 0 {
		return true, nil
	}
	l.failed = true
	return true, errStorage
}

func (l *statementLog) take() []string {
	l.mu.Lock()
	defer l.mu.Unlock()

	statements := l.statements
	l.statements = nil
	return statements
}

// newLoggedPool opens an application-role pool that records every permission_relationships query and can fail an
// acquisition.
func newLoggedPool(t *testing.T, db *testpostgres.Database) (*pgxpool.Pool, *statementLog) {
	t.Helper()

	statements := &statementLog{}
	config := db.AppPool.Config()
	config.ConnConfig.Tracer = statements
	config.PrepareConn = statements.prepareConn
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool, statements
}
