package e2e_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v4"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

// fixtureRelationship is one permission_relationships row in a relationships.json seed file. Object and subject
// are type:id, for example app:root and user:<uuid>.
type fixtureRelationship struct {
	Tenant   string `json:"tenant"`
	Object   string `json:"object"`
	Relation string `json:"relation"`
	Subject  string `json:"subject"`
}

const insertRelationshipSQL = `insert into permission_relationships
	(tenant, object_type, object_id, relation, subject_type, subject_id)
	values ($1, $2, $3, $4, $5, $6)`

// Test safety: every reset seeds this production baseline for subjects outside the cast and every case's seeds, so
// parallel scenarios can prove a real production grant or ban stays in production without writing tadoku/prod. They
// only read it, through requireProductionBaseline.
var (
	productionAdmin = fixtureRelationship{
		Tenant:   "tadoku/prod",
		Object:   "app:root",
		Relation: "admins",
		Subject:  "user:aa000000-0000-4000-8000-000000000001",
	}
	productionBan = fixtureRelationship{
		Tenant:   "tadoku/prod",
		Object:   "app:root",
		Relation: "banned",
		Subject:  "user:bb000000-0000-4000-8000-000000000002",
	}
)

// resetRelationships replaces every tenant's stored relationships with the production baseline and the rows in
// seedFiles, in one transaction on the owner pool. Run it after every PostgreSQL reset, after the seeds that register
// the rows' tenants. Missing files are skipped.
func resetRelationships(ctx context.Context, pool *pgxpool.Pool, seedFiles ...string) error {
	batch := &pgx.Batch{}
	batch.Queue("delete from permission_relationships")
	for _, relationship := range []fixtureRelationship{productionAdmin, productionBan} {
		relationship.queue(batch, relationship.Tenant)
	}

	for _, seedFile := range seedFiles {
		relationships, err := readRelationships(seedFile)
		if err != nil {
			return err
		}
		for index, relationship := range relationships {
			if relationship.Tenant == "" {
				return fmt.Errorf("relationship seed %s[%d] needs a tenant", seedFile, index)
			}
			relationship.queue(batch, relationship.Tenant)
		}
	}

	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		return tx.SendBatch(ctx, batch).Close()
	})
	if err != nil {
		return fmt.Errorf("seed relationships (register a test tenant in the case's setup.sql first): %w", err)
	}
	return nil
}

// readRelationships returns no rows for a missing file. It leaves the tenant to the caller.
func readRelationships(seedFile string) ([]fixtureRelationship, error) {
	contents, err := os.ReadFile(seedFile)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read relationship seed %s: %w", seedFile, err)
	}

	decoder := json.NewDecoder(bytes.NewReader(contents))
	decoder.DisallowUnknownFields()
	var relationships []fixtureRelationship
	err = decoder.Decode(&relationships)
	if err == nil && relationships == nil {
		err = errors.New("got null")
	}
	if err == nil && decoder.Decode(&json.RawMessage{}) != io.EOF {
		err = errors.New("got more than one JSON value")
	}
	if err != nil {
		return nil, fmt.Errorf(
			"decode relationship seed %s, one array of {tenant, object, relation, subject}: %w", seedFile, err,
		)
	}

	for index, relationship := range relationships {
		_, _, objectOK := strings.Cut(relationship.Object, ":")
		_, _, subjectOK := strings.Cut(relationship.Subject, ":")
		if !objectOK || !subjectOK || relationship.Relation == "" {
			return nil, fmt.Errorf(
				"relationship seed %s[%d] needs a relation and type:id object and subject",
				seedFile,
				index,
			)
		}
	}
	return relationships, nil
}

func (relationship fixtureRelationship) queue(batch *pgx.Batch, tenant string) {
	objectType, objectID, _ := strings.Cut(relationship.Object, ":")
	subjectType, subjectID, _ := strings.Cut(relationship.Subject, ":")
	batch.Queue(insertRelationshipSQL, tenant, objectType, objectID, relationship.Relation, subjectType, subjectID)
}

// requireProductionBaseline fails unless tadoku/prod still holds the baseline relationship, read in a read-only
// transaction, so a case that sends its subject to a test tenant cannot pass without a production grant or ban.
func requireProductionBaseline(t testing.TB, relationship fixtureRelationship) {
	t.Helper()
	objectType, objectID, _ := strings.Cut(relationship.Object, ":")
	subjectType, subjectID, _ := strings.Cut(relationship.Subject, ":")

	var held bool
	err := pgx.BeginTxFunc(t.Context(), api.db.Pool, pgx.TxOptions{AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		return tx.QueryRow(t.Context(), `select exists (
			select
			from permission_relationships
			where tenant = $1
				and object_type = $2
				and object_id = $3
				and relation = $4
				and subject_type = $5
				and subject_id = $6
			)`,
			relationship.Tenant, objectType, objectID, relationship.Relation, subjectType, subjectID,
		).Scan(&held)
	})
	if err != nil {
		t.Fatal(err)
	}
	if !held {
		t.Fatalf("production baseline %+v is missing; a serial test reset PostgreSQL without resetRelationships", relationship)
	}
}

// checkTokenBaseline fails a request whose bearer token names a production baseline subject unless the case declares
// that relationship as its baseline, a declared case that sends other than exactly one Authorization value or whose
// token's subject is not its baseline's, and a declared baseline tadoku/prod no longer holds, so a case proving a
// production grant or ban stays in production cannot pass without testing it.
func checkTokenBaseline(t testing.TB, declared *fixtureRelationship, request *http.Request) {
	t.Helper()
	if values := request.Header.Values("Authorization"); declared != nil && len(values) != 1 {
		t.Fatalf("a baseline case sends exactly one bearer token, so the router authenticates its subject; got %d "+
			"Authorization values", len(values))
	}
	var subjects []string
	var named *fixtureRelationship
	for _, value := range request.Header.Values("Authorization") {
		scheme, token, _ := strings.Cut(value, " ")
		claims := jwt.MapClaims{}
		if !strings.EqualFold(scheme, "Bearer") {
			continue
		}
		if _, _, err := jwt.NewParser().ParseUnverified(token, claims); err != nil {
			continue
		}
		subject, _ := claims["sub"].(string)
		subjects = append(subjects, subject)
		for _, relationship := range []fixtureRelationship{productionAdmin, productionBan} {
			if relationship.Subject != "user:"+subject {
				continue
			}
			if named != nil && *named != relationship {
				t.Fatalf("the request's tokens name two production baseline subjects; send one")
			}
			named = &relationship
		}
	}
	subject := strings.Join(subjects, ", ")
	switch {
	case declared == nil && named != nil:
		t.Fatalf("the token names production baseline subject %s; run the case with runBaselineCase", named.Subject)
	case declared != nil && (named == nil || *named != *declared):
		t.Fatalf("the case declares production baseline %+v, but its token's subject is %q", *declared, subject)
	case declared != nil:
		requireProductionBaseline(t, *declared)
	}
}

// checkProductionBaseline fails unless the baseline's subjects hold exactly the baseline relationships, in any tenant.
func checkProductionBaseline(ctx context.Context, pool *pgxpool.Pool) error {
	baseline := []fixtureRelationship{productionAdmin, productionBan}
	var subjects []string
	for _, relationship := range baseline {
		_, id, _ := strings.Cut(relationship.Subject, ":")
		subjects = append(subjects, id)
	}
	rows, err := pool.Query(ctx, `select tenant,
			object_type || ':' || object_id,
			relation,
			subject_type || ':' || subject_id
		from permission_relationships
		where subject_id::text = any($1)
		order by subject_id, tenant, object_type, object_id, relation`, subjects)
	if err != nil {
		return fmt.Errorf("read production baseline: %w", err)
	}
	held, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (fixtureRelationship, error) {
		var relationship fixtureRelationship
		err := row.Scan(&relationship.Tenant, &relationship.Object, &relationship.Relation, &relationship.Subject)
		return relationship, err
	})
	if err != nil {
		return fmt.Errorf("read production baseline: %w", err)
	}
	if !slices.Equal(held, baseline) {
		return fmt.Errorf(
			"production baseline subjects hold %+v, want exactly %+v; scenarios only read the baseline",
			held,
			baseline,
		)
	}
	return nil
}

func TestScenarioRequestsCheckTheirTokensProductionBaseline(t *testing.T) {
	serialtest.Require(t, "the production relationship baseline")
	api.reset(t, "")
	admin := readHTTPRequest(t, "testdata/BannedUsers/200_test_production_admin")
	banned := readHTTPRequest(t, "testdata/BannedUsers/200_test_production_ban_not_inherited")
	guest := readHTTPRequest(t, "testdata/BannedUsers/200_test_guest")
	lowercase := readHTTPRequest(t, "testdata/BannedUsers/200_test_production_admin")
	_, token, _ := strings.Cut(lowercase.Header.Get("Authorization"), " ")
	lowercase.Header.Set("Authorization", "bearer "+token)
	second := readHTTPRequest(t, "testdata/BannedUsers/200_test_production_admin")
	second.Header["Authorization"] = []string{"Bearer malformed", "Bearer " + token}
	two := readHTTPRequest(t, "testdata/BannedUsers/200_test_production_ban_not_inherited")
	member := readHTTPRequest(t, "testdata/BannedUsers/200_admin").Header.Get("Authorization")
	two.Header["Authorization"] = []string{member, two.Header.Get("Authorization")}
	check := func(declared *fixtureRelationship, request *http.Request) []string {
		return observe(t, func(t testing.TB) { checkTokenBaseline(t, declared, request) })
	}
	for _, test := range []struct {
		name     string
		declared *fixtureRelationship
		request  *http.Request
		want     string
	}{
		{name: "declared admin", declared: &productionAdmin, request: admin},
		{name: "declared ban", declared: &productionBan, request: banned},
		{name: "no baseline subject", request: guest},
		{name: "undeclared baseline subject", request: admin, want: "run the case with runBaselineCase"},
		{name: "lowercase scheme", request: lowercase, want: "run the case with runBaselineCase"},
		{name: "baseline subject in a later header", request: second, want: "run the case with runBaselineCase"},
		{
			name:     "a declared case sending two tokens",
			declared: &productionBan,
			request:  two,
			want:     "exactly one bearer",
		},
		{name: "another user's token", declared: &productionAdmin, request: guest, want: "its token's subject"},
		{name: "the other baseline", declared: &productionAdmin, request: banned, want: "its token's subject"},
	} {
		failures := check(test.declared, test.request)
		if test.want == "" && len(failures) != 0 ||
			test.want != "" && (len(failures) != 1 || !strings.Contains(failures[0], test.want)) {
			t.Errorf("%s: failures %q, want %q", test.name, failures, test.want)
		}
	}

	defer api.reset(t, "")
	remove := "delete from permission_relationships where tenant = 'tadoku/prod'"
	if _, err := api.db.Pool.Exec(t.Context(), remove); err != nil {
		t.Fatal(err)
	}
	for _, declared := range []*fixtureRelationship{&productionAdmin, &productionBan} {
		request := admin
		if declared == &productionBan {
			request = banned
		}
		if failures := check(declared, request); len(failures) != 1 || !strings.Contains(failures[0], "is missing") {
			t.Errorf("%s without the baseline: failures %q, want the missing-baseline failure",
				declared.Relation, failures)
		}
	}
}

func TestReadRelationshipsRejectsAnythingButOneArray(t *testing.T) {
	row := `{"tenant": "test/a", "object": "app:root", "relation": "admins", "subject": "user:u1"}`
	for name, contents := range map[string]string{
		"null":          `null`,
		"object":        row,
		"trailing JSON": "[" + row + "] []",
	} {
		file := filepath.Join(t.TempDir(), "relationships.json")
		if err := os.WriteFile(file, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
		if rows, err := readRelationships(file); err == nil {
			t.Errorf("%s: read %d rows, want an error", name, len(rows))
		}
	}

	file := filepath.Join(t.TempDir(), "relationships.json")
	if err := os.WriteFile(file, []byte("["+row+"]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if rows, err := readRelationships(file); err != nil || len(rows) != 1 {
		t.Errorf("one-row array: %d rows, error %v; want 1 row", len(rows), err)
	}
}
