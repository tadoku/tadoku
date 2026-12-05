package e2e_test

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// fixtureRule checks the checked-in fixtures under root and returns one message per violation.
type fixtureRule func(root string) ([]string, error)

var fixtureRules = []struct {
	name  string
	check fixtureRule
}{
	{"repeated_case_seed", lintRepeatedSeeds},
	{"tenant_registration", lintTenantRegistrations},
	{"request_body", lintRequestBodies},
	{"request_credentials", lintRequestCredentials},
	{"cast_hashes", lintCastHashes},
	{"cast_deletes", lintCastDeletes},
	{"baseline_subjects", lintBaselineSubjects},
	{"session_cookies", lintSessionCookies},
	{"verify_order", lintVerifyOrder},
	{"cast_members", lintCastMembers},
}

func TestFixtureLint(t *testing.T) {
	for _, rule := range fixtureRules {
		t.Run(rule.name, func(t *testing.T) {
			problems, err := rule.check("testdata")
			if err != nil {
				t.Fatal(err)
			}
			for _, problem := range problems {
				t.Error(problem)
			}
		})
	}
}

func lintRepeatedSeeds(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		parts := strings.Split(name, "/")
		base := parts[len(parts)-1]
		if len(parts) != 3 || parts[0] == "journeys" || len(contents) == 0 ||
			(base != "setup.sql" && base != "finalize.sql" && base != "relationships.json") {
			return nil
		}
		operationSeed, err := os.ReadFile(filepath.Join(root, parts[0], base))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if bytes.Equal(contents, operationSeed) {
			problems = append(problems, fmt.Sprintf(
				"%s repeats %s/%s; delete it to inherit the operation seed",
				name,
				parts[0],
				base,
			))
		}
		return nil
	})
	return problems, err
}

var (
	tenantInsertPattern     = regexp.MustCompile(`(?is)\binsert\s+into\s+(?:public\.)?tenants\b[^;]*`)
	tenantOnConflictPattern = regexp.MustCompile(`(?is)\bon\s+conflict\s*\(\s*key\s*\)\s*do\s+nothing\b`)
)

func lintTenantRegistrations(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if !strings.HasSuffix(name, ".sql") {
			return nil
		}
		for _, statement := range tenantInsertPattern.FindAll(contents, -1) {
			if !tenantOnConflictPattern.Match(statement) {
				problems = append(problems, fmt.Sprintf(
					"%s registers a tenant without on conflict (key) do nothing, so a second case seed fails", name))
			}
		}
		return nil
	})
	return problems, err
}

var bcryptCostPattern = regexp.MustCompile(`\$2[aby]\$([0-9]{2})\$`)

// lintCastHashes keeps fixture password hashes at cost 4, except the production-cost fixtures that timing and
// password-policy checks use, which keep production cost 12.
func lintCastHashes(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if !strings.HasSuffix(name, ".sql") {
			return nil
		}
		want := "04"
		if strings.Contains(path.Base(name), "production-password-cost") {
			want = "12"
		}
		for _, match := range bcryptCostPattern.FindAllSubmatch(contents, -1) {
			if string(match[1]) != want {
				problems = append(problems, fmt.Sprintf(
					"%s has a cost-%s password hash, want cost %s",
					name,
					match[1],
					want,
				))
			}
		}
		return nil
	})
	return problems, err
}

var (
	uuidPattern          = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)
	setupSeedPattern     = regexp.MustCompile(`(^|/)setup(\.[a-z0-9_-]+)?\.sql$`)
	accountDeletePattern = regexp.MustCompile(`(?is)\bdelete\s+from\s+(?:public\.)?(?:users|accounts)\b[^;]*`)
)

// lintCastDeletes refuses a setup seed that deletes a member of the account cast: accounts.sql runs after it and
// restores the member, so the removal belongs in finalize.sql.
func lintCastDeletes(root string) ([]string, error) {
	accounts, err := os.ReadFile(filepath.Join(root, "accounts.sql"))
	if err != nil {
		return nil, err
	}
	cast := uuidPattern.FindAllString(string(accounts), -1)

	var problems []string
	err = walkFixtures(root, func(name string, contents []byte) error {
		if !setupSeedPattern.MatchString(name) {
			return nil
		}
		for _, statement := range accountDeletePattern.FindAllString(string(contents), -1) {
			for _, id := range uuidPattern.FindAllString(statement, -1) {
				if slices.Contains(cast, id) {
					problems = append(problems, fmt.Sprintf(
						"%s deletes cast member %s, which accounts.sql restores; delete it in finalize.sql", name, id))
				}
			}
		}
		return nil
	})
	return problems, err
}

// lintBaselineSubjects keeps the production baseline's subjects out of every seed, so scenarios only read the
// baseline and no test grants, bans or creates its subjects.
func lintBaselineSubjects(root string) ([]string, error) {
	var subjects []string
	for _, relationship := range []fixtureRelationship{productionAdmin, productionBan} {
		_, id, _ := strings.Cut(relationship.Subject, ":")
		subjects = append(subjects, id)
	}

	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		seed := strings.HasSuffix(name, ".sql") && path.Base(name) != "verify.sql"
		if !seed && path.Base(name) != "relationships.json" {
			return nil
		}
		for _, subject := range subjects {
			if bytes.Contains(contents, []byte(subject)) {
				problems = append(problems, fmt.Sprintf(
					"%s seeds production baseline subject %s; scenarios only read the baseline",
					name,
					subject,
				))
			}
		}
		return nil
	})
	return problems, err
}

var (
	sqlCommentPattern = regexp.MustCompile(`--[^\n]*`)
	topLevelFrom      = regexp.MustCompile(`(?i)\bfrom\b`)
	topLevelOrderBy   = regexp.MustCompile(`(?i)\border\s+by\b`)
)

// lintVerifyOrder requires a verify query that reads rows to end with order by, so the aggregated result is
// deterministic. A query without a top-level from returns one row.
func lintVerifyOrder(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if path.Base(name) != "verify.sql" {
			return nil
		}
		query := topLevelSQL(sqlCommentPattern.ReplaceAllString(string(contents), ""))
		froms := topLevelFrom.FindAllStringIndex(query, -1)
		if len(froms) == 0 {
			return nil
		}
		orders := topLevelOrderBy.FindAllStringIndex(query, -1)
		if len(orders) == 0 || orders[len(orders)-1][0] < froms[len(froms)-1][0] {
			problems = append(problems, fmt.Sprintf("%s must end with order by", name))
		}
		return nil
	})
	return problems, err
}

// topLevelSQL blanks parenthesized text and string literals so only the outermost statement's keywords remain.
func topLevelSQL(query string) string {
	var out strings.Builder
	depth, quoted := 0, false
	for _, r := range query {
		switch {
		case r == '\'':
			quoted = !quoted
		case quoted:
		case r == '(':
			depth++
		case r == ')':
			depth--
		case depth == 0:
			out.WriteRune(r)
			continue
		}
		out.WriteRune(' ')
	}
	return out.String()
}

// walkFixtures calls fn with every file under root, named by its slash-separated path relative to root. Bazel
// runfiles are symlinks, so it reads through them.
func walkFixtures(root string, fn func(name string, contents []byte) error) error {
	return filepath.WalkDir(root, func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		name, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		contents, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		return fn(filepath.ToSlash(name), contents)
	})
}
