package languages_test

import (
	"errors"
	"maps"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestLanguagesRepositoryListsByName(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.Reset(tenantCtx); err != nil {
		t.Fatal(err)
	}

	if _, err := db.Pool.Exec(tenantCtx, `
		insert into languages (code, name)
		values
			('test-z', 'Zulu test'),
			('test-a', 'Ainu test')`); err != nil {
		t.Fatal(err)
	}

	items, err := languages.NewLanguagesRepository(db.Pool).ListLanguages(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) < 2 {
		t.Fatalf("languages=%d, want at least 2", len(items))
	}
	if got := items[0]; got != (languages.Language{Code: "afr", Name: "Afrikaans"}) {
		t.Errorf("first language=%+v, want Afrikaans", got)
	}
	if got := items[len(items)-1]; got != (languages.Language{Code: "test-z", Name: "Zulu test"}) {
		t.Errorf("last language=%+v, want Zulu test", got)
	}

	if _, err := db.Pool.Exec(tenantCtx, "delete from scoring_rules; delete from languages"); err != nil {
		t.Fatal(err)
	}
	items, err = languages.NewLanguagesRepository(db.Pool).ListLanguages(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	if items == nil || len(items) != 0 {
		t.Errorf("empty languages=%v, want non-nil empty slice", items)
	}
}

func TestLanguagesRepositoryCreatesLanguageAndRejectsDuplicateCode(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.Reset(tenantCtx); err != nil {
		t.Fatal(err)
	}

	repository := languages.NewLanguagesRepository(db.Pool)
	parameters := languages.CreateLanguageParameters{Code: "test-new", Name: "  Test language  "}
	if err := repository.CreateLanguage(tenantCtx, parameters); err != nil {
		t.Fatal(err)
	}

	var name string
	if err := db.Pool.QueryRow(tenantCtx, "select name from languages where code = $1", parameters.Code).Scan(&name); err != nil {
		t.Fatal(err)
	}
	if name != parameters.Name {
		t.Errorf("name=%q, want exact %q", name, parameters.Name)
	}

	duplicate := parameters
	duplicate.Name = "Replacement"
	if err := repository.CreateLanguage(tenantCtx, duplicate); !errors.Is(err, languages.ErrLanguageAlreadyExists) {
		t.Errorf("duplicate error=%v, want language already exists", err)
	}
	if err := db.Pool.QueryRow(tenantCtx, "select name from languages where code = $1", parameters.Code).Scan(&name); err != nil {
		t.Fatal(err)
	}
	if name != parameters.Name {
		t.Errorf("name after conflict=%q, want original %q", name, parameters.Name)
	}
}

func TestLanguagesRepositoryUpdatesLanguageAndRejectsMissingCode(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.Reset(tenantCtx); err != nil {
		t.Fatal(err)
	}

	repository := languages.NewLanguagesRepository(db.Pool)
	parameters := languages.UpdateLanguageParameters{Code: "jpn", Name: "  Updated Japanese  "}
	if err := repository.UpdateLanguage(tenantCtx, parameters); err != nil {
		t.Fatal(err)
	}

	var name string
	if err := db.Pool.QueryRow(tenantCtx, "select name from languages where code = $1", parameters.Code).Scan(&name); err != nil {
		t.Fatal(err)
	}
	if name != parameters.Name {
		t.Errorf("name=%q, want exact %q", name, parameters.Name)
	}

	missing := languages.UpdateLanguageParameters{Code: "missing", Name: "Unknown"}
	if err := repository.UpdateLanguage(tenantCtx, missing); !errors.Is(err, languages.ErrLanguageNotFound) {
		t.Errorf("missing error=%v, want language not found", err)
	}
}

func TestLanguagesRepositoryChecksLanguagesExist(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.Reset(tenantCtx); err != nil {
		t.Fatal(err)
	}

	repository := languages.NewLanguagesRepository(db.Pool)
	for _, test := range []struct {
		name  string
		codes []string
		want  bool
	}{
		{name: "known", codes: []string{"jpn", "eng"}, want: true},
		{name: "duplicate known", codes: []string{"jpn", "jpn"}, want: true},
		{name: "unknown", codes: []string{"jpn", "missing"}, want: false},
	} {
		exist, err := repository.LanguagesExist(tenantCtx, test.codes)
		if err != nil {
			t.Fatal(err)
		}
		if exist != test.want {
			t.Errorf("%s: exist=%t, want %t", test.name, exist, test.want)
		}
	}
}

func TestLanguagesRepositoryNamesRequestedCodes(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.Reset(tenantCtx); err != nil {
		t.Fatal(err)
	}

	names, err := languages.NewLanguagesRepository(db.Pool).LanguageNames(tenantCtx, []string{"jpn", "jpn", "missing"})
	if err != nil {
		t.Fatal(err)
	}

	want := map[string]string{"jpn": "Japanese"}
	if !maps.Equal(names, want) {
		t.Errorf("names=%v, want %v", names, want)
	}
}
