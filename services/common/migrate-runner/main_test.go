package main

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
)

type fakeMigration struct {
	upErr            error
	sourceCloseErr   error
	databaseCloseErr error
	upCalled         bool
	closeCalled      bool
}

func setPostgresEnvironment(t *testing.T) {
	t.Helper()
	t.Setenv("POSTGRES_HOST", "db")
	t.Setenv("POSTGRES_DATABASE", "database")
	t.Setenv("POSTGRES_USER", "user")
	t.Setenv("POSTGRES_PASSWORD", "password")
	t.Setenv("POSTGRES_SSLMODE", "require")
}

func (m *fakeMigration) Up() error {
	m.upCalled = true
	return m.upErr
}

func (m *fakeMigration) Close() (error, error) {
	m.closeCalled = true
	return m.sourceCloseErr, m.databaseCloseErr
}

func TestRunSuccessfulMigration(t *testing.T) {
	setPostgresEnvironment(t)
	runner := &fakeMigration{}
	var stdout bytes.Buffer
	var stderr bytes.Buffer

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		&stdout,
		&stderr,
		func(sourceURL, databaseURL string) (migration, error) {
			if sourceURL != "file:///migrations" {
				t.Errorf("sourceURL = %q, want %q", sourceURL, "file:///migrations")
			}
			want := "postgres://user:password@db:5432/database?application_name=migrate-runner&sslmode=require"
			if databaseURL != want {
				t.Errorf("databaseURL = %q, want %q", databaseURL, want)
			}
			return runner, nil
		},
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if !runner.upCalled {
		t.Error("runner.upCalled = false, want true")
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
	if got := stdout.String(); got != "" {
		t.Errorf("stdout.String() = %q, want empty", got)
	}
	if got := stderr.String(); got != "" {
		t.Errorf("stderr.String() = %q, want empty", got)
	}
}

func TestRunNoChangeSucceeds(t *testing.T) {
	setPostgresEnvironment(t)
	runner := &fakeMigration{upErr: migrate.ErrNoChange}
	var stdout bytes.Buffer
	var stderr bytes.Buffer

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		&stdout,
		&stderr,
		func(string, string) (migration, error) {
			return runner, nil
		},
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
	if got := stdout.String(); got != "no change\n" {
		t.Errorf("stdout.String() = %q, want %q", got, "no change\n")
	}
	if got := stderr.String(); got != "" {
		t.Errorf("stderr.String() = %q, want empty", got)
	}
}

func TestRunMigrationFailureFailsAndCloses(t *testing.T) {
	setPostgresEnvironment(t)
	runner := &fakeMigration{upErr: errors.New("migration failed")}
	var stdout bytes.Buffer
	var stderr bytes.Buffer

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		&stdout,
		&stderr,
		func(string, string) (migration, error) {
			return runner, nil
		},
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
	if got := stdout.String(); got != "" {
		t.Errorf("stdout.String() = %q, want empty", got)
	}
	if got := stderr.String(); !strings.Contains(got, "migration failed") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "migration failed")
	}
	want := "migrate: recover with: scripts/ops/migration-incident --help\n"
	if got := stderr.String(); !strings.HasSuffix(got, want) {
		t.Errorf("stderr.String() = %q, want ending with %q", got, want)
	}
}

func TestRunMigrationFailurePrintsConfiguredRecoveryCommand(t *testing.T) {
	setPostgresEnvironment(t)
	t.Setenv("MIGRATE_RECOVERY_COMMAND", "scripts/ops/migration-incident --branch r1 collect")
	var stderr bytes.Buffer

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		io.Discard,
		&stderr,
		func(string, string) (migration, error) {
			return &fakeMigration{upErr: errors.New("migration failed")}, nil
		},
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	want := "migrate: recover with: scripts/ops/migration-incident --branch r1 collect\n"
	if got := stderr.String(); !strings.HasSuffix(got, want) {
		t.Errorf("stderr.String() = %q, want ending with %q", got, want)
	}
}

func TestRunRejectsInvalidArgumentsBeforeInitialization(t *testing.T) {
	var stderr bytes.Buffer
	factoryCalled := false

	exitCode := run(
		[]string{"-source", "file:///migrations", "down"},
		&bytes.Buffer{},
		&stderr,
		func(string, string) (migration, error) {
			factoryCalled = true
			return nil, nil
		},
	)

	if exitCode != 2 {
		t.Errorf("exitCode = %v, want %v", exitCode, 2)
	}
	if factoryCalled {
		t.Error("factoryCalled = true, want false")
	}
	if got := stderr.String(); !strings.Contains(got, "expected command: up") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "expected command: up")
	}
}

func TestRunRejectsRemovedDatabaseFlag(t *testing.T) {
	var stderr bytes.Buffer
	exitCode := run(
		[]string{"-source", "file:///migrations", "-database", "postgres://database", "up"},
		&bytes.Buffer{},
		&stderr,
		func(string, string) (migration, error) { return nil, nil },
	)

	if exitCode != 2 {
		t.Errorf("exitCode = %v, want %v", exitCode, 2)
	}
	if got := stderr.String(); !strings.Contains(got, "flag provided but not defined: -database") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "flag provided but not defined: -database")
	}
}

func TestRunUsesIndividualPostgresEnvironment(t *testing.T) {
	t.Setenv("POSTGRES_HOST", "db")
	t.Setenv("POSTGRES_DATABASE", "database")
	t.Setenv("POSTGRES_USER", "user")
	t.Setenv("POSTGRES_PASSWORD", "sentinel:/?#")
	t.Setenv("POSTGRES_SSLMODE", "require")
	var stderr bytes.Buffer

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		&bytes.Buffer{},
		&stderr,
		func(_, databaseURL string) (migration, error) {
			if !strings.Contains(databaseURL, "sentinel%3A%2F%3F%23") {
				t.Errorf("databaseURL = %q, want containing %q", databaseURL, "sentinel%3A%2F%3F%23")
			}
			return nil, errors.New("sentinel:/?#")
		},
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if got := stderr.String(); strings.Contains(got, "sentinel") {
		t.Errorf("stderr.String() = %q, want not containing %q", got, "sentinel")
	}
}

func TestRunInitializationFailure(t *testing.T) {
	setPostgresEnvironment(t)
	var stderr bytes.Buffer
	expectedErr := errors.New("cannot initialize")

	exitCode := run(
		[]string{"-source", "file:///migrations", "up"},
		&bytes.Buffer{},
		&stderr,
		func(string, string) (migration, error) {
			return nil, expectedErr
		},
	)

	if exitCode != 1 {
		t.Fatalf("exitCode = %v, want %v", exitCode, 1)
	}
	if got := stderr.String(); !strings.Contains(got, expectedErr.Error()) {
		t.Errorf("stderr.String() = %q, want containing %q", got, expectedErr.Error())
	}
}
