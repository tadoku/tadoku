package e2e_test

import (
	"encoding/base64"
	"encoding/json"
	"maps"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v4"
)

func TestFixtureLintRules(t *testing.T) {
	signer := newLintSigner(t)
	reader := signer.sign(t, "kid-a", jwt.MapClaims{"sub": "11111111-1111-4111-8111-111111111111", "type": "user"})
	readerAgain := signer.sign(t, "kid-b", jwt.MapClaims{"sub": "11111111-1111-4111-8111-111111111111", "type": "user"})
	service := signer.sign(t, "kid-a", jwt.MapClaims{"sub": "system:serviceaccount:test:worker", "type": "service"})
	edited := strings.Split(reader, ".")
	editedClaims := `{"sub":"22222222-2222-4222-8222-222222222222","type":"user"}`
	edited[1] = base64.RawURLEncoding.EncodeToString([]byte(editedClaims))
	casts := map[string]string{}
	for _, who := range castMembers {
		casts[string(who)] = reader
	}
	castJSON, err := json.Marshal(casts)
	if err != nil {
		t.Fatal(err)
	}
	casts["retired"] = reader
	extraCastJSON, err := json.Marshal(casts)
	if err != nil {
		t.Fatal(err)
	}
	get := func(token string) string {
		return "GET /items HTTP/1.1\nHost: api.test\nAuthorization: Bearer " + token + "\n\n"
	}
	post := func(contentType, body string) string {
		return "POST /items HTTP/1.1\nHost: api.test\nAuthorization: Bearer " + reader +
			"\nContent-Type: " + contentType + "\nContent-Length: " + strconv.Itoa(len(body)) + "\n\n" + body
	}
	cookieRequest := "POST /identity/logout HTTP/1.1\nHost: api.test\nCookie: tadoku_session=c2Vzc2lvbg\n\n"
	cookieSeed := "-- Test safety: synthetic session (cookie c2Vzc2lvbg)\n" +
		"insert into sessions (token_hash) values ('" + sha256Hex("c2Vzc2lvbg") + "');\n"
	accounts := "insert into users (id) values ('11111111-1111-4111-8111-111111111111');\n" +
		"insert into accounts (password_hash) values ('$2b$04$abcdefghijklmnopqrstuv');\n"
	baselineAdmin := strings.TrimPrefix(productionAdmin.Subject, "user:")

	checkFixtureRuleCases(t, []fixtureRuleCase{
		{
			name: "case seed byte-identical to its operation seed",
			rule: lintRepeatedSeeds,
			allowed: map[string]string{
				"Op/setup.sql":          "select 1;\n",
				"Op/200_own/setup.sql":  "select 2;\n",
				"Op/200_none/setup.sql": "",
			},
			violating: map[string]string{"Op/200_same/setup.sql": "select 1;\n"},
		},
		{
			name:      "case relationships byte-identical to the operation's",
			rule:      lintRepeatedSeeds,
			allowed:   map[string]string{"Op/relationships.json": "[]\n"},
			violating: map[string]string{"Op/200_same/relationships.json": "[]\n"},
		},
		{
			name: "tenant registration without on conflict",
			rule: lintTenantRegistrations,
			allowed: map[string]string{
				"Op/200_a/setup.sql": "insert into tenants (key, kind)\n" +
					"values ('e2e/a-0000000a', 'test')\n" +
					"on conflict (key) do nothing;\n",
			},
			violating: map[string]string{
				"Op/200_b/setup.sql": "insert into tenants (key, kind) values ('e2e/b-0000000b', 'test');\n",
			},
		},
		{
			name: "successful case with a non-JSON body",
			rule: lintRequestBodies,
			allowed: map[string]string{
				"Op/200_json/request.http":  post("application/json", `{"a":1}`),
				"Op/400_plain/request.http": post("text/plain", "a=1"),
			},
			violating: map[string]string{"Op/200_plain/request.http": post("text/plain", `{"a":1}`)},
		},
		{
			name:      "successful case with a malformed JSON body",
			rule:      lintRequestBodies,
			allowed:   map[string]string{"Op/400_malformed/request.http": post("application/json", `{"a":`)},
			violating: map[string]string{"Op/201_malformed/request.http": post("application/json", `{"a":`)},
		},
		{
			name: "golden request without a bearer token",
			rule: lintRequestCredentials,
			allowed: map[string]string{
				"authentication.jwks.json":                  signer.jwks(t),
				"Op/200_reader/request.http":                get(reader),
				"Op/401_anonymous/request.http":             "GET /items HTTP/1.1\nHost: api.test\n\n",
				"Authentication/400_no_bearer/request.http": "GET /test HTTP/1.1\nHost: api.test\n\n",
			},
			violating: map[string]string{"Op/200_anonymous/request.http": "GET /items HTTP/1.1\nHost: api.test\n\n"},
		},
		{
			name:      "golden request with a non-user token",
			rule:      lintRequestCredentials,
			allowed:   map[string]string{"authentication.jwks.json": signer.jwks(t)},
			violating: map[string]string{"Op/200_service/request.http": get(service)},
		},
		{
			name: "hand-edited token claims",
			rule: lintRequestCredentials,
			allowed: map[string]string{
				"authentication.jwks.json":                      signer.jwks(t),
				"journeys/cast.json":                            `{"user":"` + reader + `"}`,
				"Authentication/401_bad_signature/request.http": get(strings.Join(edited, ".")),
			},
			violating: map[string]string{"Op/200_edited/request.http": get(strings.Join(edited, "."))},
		},
		{
			name: "same claims signed by a second key",
			rule: lintRequestCredentials,
			allowed: map[string]string{
				"authentication.jwks.json":         signer.jwks(t),
				"Op/200_reader/request.http":       get(reader),
				"Op/200_reader_again/request.http": get(reader),
			},
			violating: map[string]string{"Other/200_reader/request.http": get(readerAgain)},
		},
		{
			name: "account cast hash above cost 4",
			rule: lintCastHashes,
			allowed: map[string]string{
				"accounts.sql":                    accounts,
				"Op/production-password-cost.sql": "select '$2b$12$abcdefghijklmnopqrstuv';\n",
			},
			violating: map[string]string{"Op/200_slow/setup.sql": "select '$2b$10$abcdefghijklmnopqrstuv';\n"},
		},
		{
			name:    "production cost fixture below cost 12",
			rule:    lintCastHashes,
			allowed: map[string]string{"accounts.sql": accounts},
			violating: map[string]string{
				"Op/scenario-production-password-cost.sql": "select '$2b$04$abcdefghijklmnopqrstuv';\n",
			},
		},
		{
			name: "setup deletes a cast account",
			rule: lintCastDeletes,
			allowed: map[string]string{
				"accounts.sql":             accounts,
				"Op/200_missing/setup.sql": "delete from users where id = '99999999-9999-4999-8999-999999999999';\n",
				"Op/200_gone/finalize.sql": "delete from users where id = '11111111-1111-4111-8111-111111111111';\n",
			},
			violating: map[string]string{
				"Op/200_gone_early/setup.sql": "delete from users\n" +
					"where id = '11111111-1111-4111-8111-111111111111';\n",
			},
		},
		{
			name:    "seed writes a production baseline subject",
			rule:    lintBaselineSubjects,
			allowed: map[string]string{"Op/200_read/golden.http": "X-Test-Identity-Subject: " + baselineAdmin + "\n"},
			violating: map[string]string{
				"Op/200_write/relationships.json": `[{"tenant":"e2e/a-0000000a","object":"app:root",` +
					`"relation":"admins","subject":"` +
					productionAdmin.Subject +
					`"}]`,
			},
		},
		{
			name: "session cookie without its seeded digest",
			rule: lintSessionCookies,
			allowed: map[string]string{
				"journeys/Seeded/setup.sql":              cookieSeed,
				"journeys/Seeded/01_logout/request.http": cookieRequest,
			},
			violating: map[string]string{
				"journeys/Unseeded/setup.sql":              "select 1;\n",
				"journeys/Unseeded/01_logout/request.http": cookieRequest,
			},
		},
		{
			name:    "session cookie without a test safety comment",
			rule:    lintSessionCookies,
			allowed: map[string]string{},
			violating: map[string]string{
				"journeys/Uncommented/setup.sql": "insert into sessions (token_hash) values ('" +
					sha256Hex("c2Vzc2lvbg") + "');\n",
				"journeys/Uncommented/01_logout/request.http": cookieRequest,
			},
		},
		{
			name: "verify query without a final order by",
			rule: lintVerifyOrder,
			allowed: map[string]string{
				"journeys/J/02_rows/verify.sql": "select id, (select count(*) from logs) as logs from users\n" +
					"order by id;\n",
				"journeys/J/03_scalar/verify.sql": "select (select json_agg(id order by id) from users) as users;\n",
			},
			violating: map[string]string{
				"journeys/J/04_unordered/verify.sql": "select (select 1 order by 1) as one, id from users\n" +
					"where id = 'a';\n",
			},
		},
		{
			name:      "cast token without a member constant",
			rule:      lintCastMembers,
			allowed:   map[string]string{"journeys/cast.json": string(castJSON)},
			violating: map[string]string{"journeys/cast.json": string(extraCastJSON)},
		},
	})
}

// fixtureRuleCase is one lint rule with fixtures it must accept and further fixtures it must report by path, or by
// the reported strings when the rule names a directory rather than a file.
type fixtureRuleCase struct {
	name      string
	rule      fixtureRule
	allowed   map[string]string
	violating map[string]string
	reported  []string
}

func checkFixtureRuleCases(t *testing.T, tests []fixtureRuleCase) {
	t.Helper()
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			allowed := t.TempDir()
			writeFixtures(t, allowed, test.allowed)
			problems, err := test.rule(allowed)
			if err != nil {
				t.Fatal(err)
			}
			if len(problems) != 0 {
				t.Fatalf("allowed fixtures reported %q", problems)
			}

			violating := t.TempDir()
			writeFixtures(t, violating, test.allowed)
			writeFixtures(t, violating, test.violating)
			problems, err = test.rule(violating)
			if err != nil {
				t.Fatal(err)
			}
			reported := test.reported
			if reported == nil {
				reported = slices.Collect(maps.Keys(test.violating))
			}
			for _, path := range reported {
				if !strings.Contains(strings.Join(problems, "\n"), path) {
					t.Errorf("violation in %s not reported; got %q", path, problems)
				}
			}
		})
	}
}
