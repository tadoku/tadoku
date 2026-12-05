package main

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4"
)

type fakeMigration struct {
	version            uint
	dirty              bool
	versionErr         error
	forceErr           error
	sourceCloseErr     error
	databaseCloseErr   error
	forcedVersion      int
	forceCalled        bool
	closeCalled        bool
	forceDoesNotUpdate bool
}

func (m *fakeMigration) Version() (uint, bool, error) {
	return m.version, m.dirty, m.versionErr
}

func (m *fakeMigration) Force(version int) error {
	m.forceCalled = true
	m.forcedVersion = version
	if m.forceErr == nil && !m.forceDoesNotUpdate {
		m.dirty = false
		if version == -1 {
			m.version = 0
			m.versionErr = migrate.ErrNilVersion
		} else {
			m.version = uint(version)
			m.versionErr = nil
		}
	}
	return m.forceErr
}

func (m *fakeMigration) Close() (error, error) {
	m.closeCalled = true
	return m.sourceCloseErr, m.databaseCloseErr
}

func runWithFake(t *testing.T, args []string, runner *fakeMigration) (int, string, string) {
	t.Helper()
	t.Setenv("POSTGRES_HOST", "db")
	t.Setenv("POSTGRES_DATABASE", "database")
	t.Setenv("POSTGRES_USER", "user")
	t.Setenv("POSTGRES_PASSWORD", "password")
	t.Setenv("POSTGRES_SSLMODE", "require")

	var stdout bytes.Buffer
	var stderr bytes.Buffer
	exitCode := run(
		args,
		&stdout,
		&stderr,
		func(sourceURL, databaseURL string) (migration, error) {
			if sourceURL != "file:///migrations" {
				t.Errorf("sourceURL = %q, want %q", sourceURL, "file:///migrations")
			}
			want := "postgres://user:password@db:5432/database?application_name=migrate-recovery&sslmode=require"
			if databaseURL != want {
				t.Errorf("databaseURL = %q, want %q", databaseURL, want)
			}
			return runner, nil
		},
	)
	return exitCode, stdout.String(), stderr.String()
}

func TestInspectCleanVersion(t *testing.T) {
	runner := &fakeMigration{version: 12}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{"-source", "file:///migrations", "inspect"},
		runner,
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if stdout != "version=12 dirty=false\n" {
		t.Errorf("stdout = %q, want %q", stdout, "version=12 dirty=false\n")
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
}

func TestInspectDirtyVersion(t *testing.T) {
	runner := &fakeMigration{version: 13, dirty: true}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{"-source", "file:///migrations", "inspect"},
		runner,
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if stdout != "version=13 dirty=true\n" {
		t.Errorf("stdout = %q, want %q", stdout, "version=13 dirty=true\n")
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
}

func TestInspectDatabaseWithoutVersion(t *testing.T) {
	runner := &fakeMigration{versionErr: migrate.ErrNilVersion}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{"-source", "file:///migrations", "inspect"},
		runner,
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if stdout != "version=nil dirty=false\n" {
		t.Errorf("stdout = %q, want %q", stdout, "version=nil dirty=false\n")
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
}

func TestForceDirtyVersion(t *testing.T) {
	runner := &fakeMigration{version: 13, dirty: true}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "12",
			"force",
		},
		runner,
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if stdout != "forced version=12 dirty=false\n" {
		t.Errorf("stdout = %q, want %q", stdout, "forced version=12 dirty=false\n")
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
	if !runner.forceCalled {
		t.Error("runner.forceCalled = false, want true")
	}
	if runner.forcedVersion != 12 {
		t.Errorf("runner.forcedVersion = %v, want %v", runner.forcedVersion, 12)
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
}

func TestForceCanResetToNilVersion(t *testing.T) {
	runner := &fakeMigration{version: 1, dirty: true}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "1",
			"-target-version", "-1",
			"-confirm-target-version", "-1",
			"force",
		},
		runner,
	)

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want %v", exitCode, 0)
	}
	if stdout != "forced version=-1 dirty=false\n" {
		t.Errorf("stdout = %q, want %q", stdout, "forced version=-1 dirty=false\n")
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
	if runner.forcedVersion != -1 {
		t.Errorf("runner.forcedVersion = %v, want %v", runner.forcedVersion, -1)
	}
}

func TestForceRejectsCleanDatabase(t *testing.T) {
	runner := &fakeMigration{version: 13}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "12",
			"force",
		},
		runner,
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if stdout != "" {
		t.Errorf("stdout = %q, want empty", stdout)
	}
	if !strings.Contains(stderr, "version 13 is not dirty") {
		t.Errorf("stderr = %q, want containing %q", stderr, "version 13 is not dirty")
	}
	if runner.forceCalled {
		t.Error("runner.forceCalled = true, want false")
	}
}

func TestForceRejectsUnexpectedDirtyVersion(t *testing.T) {
	runner := &fakeMigration{version: 14, dirty: true}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "12",
			"force",
		},
		runner,
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if stdout != "" {
		t.Errorf("stdout = %q, want empty", stdout)
	}
	if !strings.Contains(stderr, "expected dirty version 13, found 14") {
		t.Errorf("stderr = %q, want containing %q", stderr, "expected dirty version 13, found 14")
	}
	if runner.forceCalled {
		t.Error("runner.forceCalled = true, want false")
	}
}

func TestForceRejectsConfirmationMismatchBeforeInitialization(t *testing.T) {
	var stderr bytes.Buffer
	factoryCalled := false
	exitCode := run(
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "11",
			"force",
		},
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
	if got := stderr.String(); !strings.Contains(got, "confirmation does not match") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "confirmation does not match")
	}
}

func TestForceRequiresEveryGuard(t *testing.T) {
	var stderr bytes.Buffer
	exitCode := run(
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"force",
		},
		&bytes.Buffer{},
		&stderr,
		func(string, string) (migration, error) {
			return nil, nil
		},
	)

	if exitCode != 2 {
		t.Errorf("exitCode = %v, want %v", exitCode, 2)
	}
	if got := stderr.String(); !strings.Contains(got, "-confirm-target-version is required") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "-confirm-target-version is required")
	}
}

func TestForceRejectsTargetBeyondDirtyVersion(t *testing.T) {
	var stderr bytes.Buffer
	exitCode := run(
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "14",
			"-confirm-target-version", "14",
			"force",
		},
		&bytes.Buffer{},
		&stderr,
		func(string, string) (migration, error) {
			return nil, nil
		},
	)

	if exitCode != 2 {
		t.Errorf("exitCode = %v, want %v", exitCode, 2)
	}
	if got := stderr.String(); !strings.Contains(got, "cannot exceed") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "cannot exceed")
	}
}

func TestInspectReportsVersionAndCloseFailures(t *testing.T) {
	runner := &fakeMigration{
		versionErr:       errors.New("cannot inspect"),
		sourceCloseErr:   errors.New("cannot close source"),
		databaseCloseErr: errors.New("cannot close database"),
	}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{"-source", "file:///migrations", "inspect"},
		runner,
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if stdout != "" {
		t.Errorf("stdout = %q, want empty", stdout)
	}
	if !strings.Contains(stderr, "cannot inspect") {
		t.Errorf("stderr = %q, want containing %q", stderr, "cannot inspect")
	}
	if !strings.Contains(stderr, "cannot close source") {
		t.Errorf("stderr = %q, want containing %q", stderr, "cannot close source")
	}
	if !strings.Contains(stderr, "cannot close database") {
		t.Errorf("stderr = %q, want containing %q", stderr, "cannot close database")
	}
}

func TestForceReportsFailureAndCloses(t *testing.T) {
	runner := &fakeMigration{
		version:  13,
		dirty:    true,
		forceErr: errors.New("cannot force"),
	}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "12",
			"force",
		},
		runner,
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if stdout != "" {
		t.Errorf("stdout = %q, want empty", stdout)
	}
	if !strings.Contains(stderr, "cannot force") {
		t.Errorf("stderr = %q, want containing %q", stderr, "cannot force")
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
}

func TestForceVerifiesUpdatedMetadata(t *testing.T) {
	runner := &fakeMigration{
		version:            13,
		dirty:              true,
		forceDoesNotUpdate: true,
	}
	exitCode, stdout, stderr := runWithFake(
		t,
		[]string{
			"-source", "file:///migrations",
			"-expected-version", "13",
			"-target-version", "12",
			"-confirm-target-version", "12",
			"force",
		},
		runner,
	)

	if exitCode != 1 {
		t.Errorf("exitCode = %v, want %v", exitCode, 1)
	}
	if stdout != "" {
		t.Errorf("stdout = %q, want empty", stdout)
	}
	if !strings.Contains(stderr, "force verification failed") {
		t.Errorf("stderr = %q, want containing %q", stderr, "force verification failed")
	}
	if !runner.closeCalled {
		t.Error("runner.closeCalled = false, want true")
	}
}

func TestRejectsUnsupportedCommandBeforeInitialization(t *testing.T) {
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
	if got := stderr.String(); !strings.Contains(got, "expected command: inspect or force") {
		t.Errorf("stderr.String() = %q, want containing %q", got, "expected command: inspect or force")
	}
}

func TestHelpDescribesCommandsAndSucceeds(t *testing.T) {
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	exitCode := run([]string{"-h"}, &stdout, &stderr, func(string, string) (migration, error) {
		t.Fatal("factory called for -h")
		return nil, nil
	})

	if exitCode != 0 {
		t.Errorf("exitCode = %v, want 0", exitCode)
	}
	for _, want := range []string{"inspect", "force", "-confirm-target-version", "scripts/ops/migration-incident"} {
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("help = %q, want containing %q", stderr.String(), want)
		}
	}
}
