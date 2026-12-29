package e2e_test

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v4"
)

func TestFixtureLintEdgeCases(t *testing.T) {
	t.Parallel()
	signer := newLintSigner(t)
	reader := signer.sign(t, "kid-a", jwt.MapClaims{"sub": "11111111-1111-4111-8111-111111111111", "type": "user"})
	jwks := signer.jwks(t)
	casts := map[string]string{}
	for _, who := range castMembers {
		casts[string(who)] = reader
	}
	casts[string(user2)] = "broken"
	brokenCast, err := json.Marshal(casts)
	if err != nil {
		t.Fatal(err)
	}
	accounts := "insert into users (id) values ('11111111-1111-4111-8111-111111111111');"
	cookie := "c2Vzc2lvbg"
	lowerCookieRequest := "POST /identity/logout HTTP/1.1\nHost: api.test\ncookie: tadoku_session=" + cookie + "\n\n"
	baseline := strings.TrimPrefix(productionAdmin.Subject, "user:")
	guest := signer.sign(t, "kid-a", jwt.MapClaims{"sub": "guest", "type": "user"})
	asBaseline := signer.sign(t, "kid-a", jwt.MapClaims{"sub": baseline, "type": "user"})
	get := func(token string) string {
		return "GET /items HTTP/1.1\nHost: api.test\nAuthorization: Bearer " + token + "\n\n"
	}

	checkFixtureRuleCases(t, []fixtureRuleCase{
		{
			name:    "unparsable bearer token",
			rule:    lintRequestCredentials,
			allowed: map[string]string{"authentication.jwks.json": jwks},
			violating: map[string]string{
				"Op/200_broken/request.http": "GET /items HTTP/1.1\nAuthorization: Bearer broken\n\n",
			},
		},
		{
			name:      "cast value that is not a fixture token",
			rule:      lintRequestCredentials,
			allowed:   map[string]string{"authentication.jwks.json": jwks},
			violating: map[string]string{"journeys/cast.json": string(brokenCast)},
		},
		{
			name: "setup deletes cast accounts by another column",
			rule: lintCastDeletes,
			allowed: map[string]string{
				"accounts.sql": accounts,
				"Op/200_missing/setup.sql": `delete from users
					where id in (
						'99999999-9999-4999-8999-999999999999',
						'77777777-7777-4777-8777-777777777777'
					);`,
			},
			violating: map[string]string{
				"Op/200_email/setup.sql": "delete from accounts where email = 'reader@example.test';",
			},
		},
		{
			name:    "order by inside a block comment",
			rule:    lintVerifyOrder,
			allowed: map[string]string{"journeys/J/01_one/verify.sql": "select 1 as one;\n"},
			violating: map[string]string{
				"journeys/J/02_commented/verify.sql": "select id from users /* order by id */;",
				"journeys/J/03_values/verify.sql":    "values (2), (1);\n",
			},
		},
		{
			name: "lowercase cookie header and a digest only in a comment",
			rule: lintSessionCookies,
			violating: map[string]string{
				"journeys/Commented/setup.sql": "-- Test safety: synthetic session (cookie " + cookie + ")\n" +
					"-- " + sha256Hex(cookie) + "\nselect 1;\n",
				"journeys/Commented/01_logout/request.http": lowerCookieRequest,
			},
		},
		{
			name:    "request writes a production baseline subject",
			rule:    lintBaselineSubjects,
			allowed: map[string]string{"Op/200_read/verify.json": `["` + baseline + `"]`},
			violating: map[string]string{
				"Op/204_grant/request.http": "PUT /authz/users/" + baseline + "/role HTTP/1.1\n\n",
			},
		},
		{
			name:      "role seed names the tenant column",
			rule:      lintRoleSeedTenants,
			allowed:   map[string]string{"Op/setup.other.sql": "insert into logs (id) values ('a');"},
			violating: map[string]string{"Other/setup.other.sql": "insert into logs (tenant, id) values ('x', 'a');"},
		},
		{
			name: "guest case signed as a user",
			rule: lintRequestCredentials,
			allowed: map[string]string{
				"authentication.jwks.json":         jwks,
				"Op/200_public_guest/request.http": get(guest),
				"Op/200_guestbook/request.http":    get(reader),
				"Op/401_guest/request.http":        get(guest),
			},
			violating: map[string]string{
				"Op/200_private_guest/request.http": get(reader),
				"Other/401_guest/request.http":      get(reader),
			},
		},
		{
			name: "token signed as a production baseline subject",
			rule: lintRequestCredentials,
			allowed: map[string]string{
				"authentication.jwks.json":                                jwks,
				"Op/200_test_production_admin_not_inherited/request.http": get(asBaseline),
			},
			violating: map[string]string{
				"Op/200_baseline/request.http":                   get(asBaseline),
				"Op/200_test_production_ban_reused/request.http": get(asBaseline),
				"Op/200_production_administered/request.http":    get(asBaseline),
				"Authentication/401_expired/request.http":        get(asBaseline),
			},
		},
		{
			name: "journey directory no test registers",
			rule: lintJourneyRegistrations,
			allowed: map[string]string{
				"testdata/journeys/Known/01_read/request.http":    "GET / HTTP/1.1\n\n",
				"testdata/journeys/Local/01_read/request.http":    "GET / HTTP/1.1\n\n",
				"testdata/journeys/Shared/01_read/request.http":   "GET / HTTP/1.1\n\n",
				"testdata/journeys/Joined/setup.sql":              "select 1;\n",
				"testdata/journeys/Scenario/01_read/request.http": "GET / HTTP/1.1\n\n",
				"testdata/journeys/Pathed/setup.sql":              "select 1;\n",
				"testdata/journeys/Pathed/relationships.json":     "[]\n",
				"testdata/journeys/Helped/01_read/request.http":   "GET / HTTP/1.1\n\n",
				"testdata/journeys/Valued/01_read/request.http":   "GET / HTTP/1.1\n\n",
				"testdata/journeys/Repeated/01_read/request.http": "GET / HTTP/1.1\n\n",
				"testdata/journeys/LocalRep/01_read/request.http": "GET / HTTP/1.1\n\n",
				"BUILD.bazel": "go_library(\n    name = \"lib\",\n    srcs = [\"listed_test.go\"],\n)\n\n" +
					"go_test(\n    name = \"e2e_test\",\n    srcs = [\n" +
					"        # Keep [sorted]; \"commented_test.go\" is off.\n" +
					"        \"dynamic_test.go\",\n        \"known_test.go\",\n" +
					"        # \"commented_test.go\",\n" +
					"        \"runners_test.go\",\n        \"shared_test.go\",\n    ],\n)\n",
				"runners_test.go": "package e2e_test\n\nconst journeysDir = \"testdata/journeys\"\n\n" +
					"func runJourney(t *testing.T, s *suite, name string, steps []step) {\n" +
					"\tresetJourney(t, s, name)\n}\n\n" +
					"func runScenarioJourney(t *testing.T, handler http.Handler, name string, steps []step) {}\n\n" +
					"func resetJourney(t *testing.T, s *suite, directory string) {}\n",
				"shared_test.go": "package e2e_test\n\nconst (\n\tshared = \"Shared\"\n\tjoined = \"Joined\"\n" +
					"\tfirst  = \"Repeated\"\n\trepeated\n)\n",
				"known_test.go": "package e2e_test\n\nfunc TestKnown(t *testing.T) {\n" +
					"\tconst journey = \"Local\"\n" +
					"\trunJourney(\n\t\tt,\n\t\ts,\n\t\t\"Known\",\n\t\tsteps,\n\t)\n" +
					"\trunJourney(t, s, journey, steps)\n" +
					"\trunJourney(t, s, shared, steps)\n" +
					"\trunScenarioJourney(t, handler, (\"Scen\" + \"ario\"), steps)\n" +
					"\tresetJourney(t, api, journeysDir+\"/\"+joined)\n" +
					"\tresetJourney(t, api, \"testdata/journeys/Pathed\")\n" +
					"\tresetJourney(t, api, \"testdata/journeys/ResetOnly\")\n" +
					"\t// runJourney(t, s, \"Orphan\", steps)\n" +
					"\trunJourney(t, s, repeated, steps)\n" +
					"\tconst (\n\t\tlocalFirst = \"LocalRep\"\n\t\tlocalRepeated\n\t)\n" +
					"\trunJourney(t, s, localRepeated, steps)\n" +
					"\thelp(t)\n\tt.Run(\"valued\", valued)\n\tbodyless(t)\n}\n\n" +
					"func bodyless(t *testing.T)\n\n" +
					"func help(t *testing.T) { runJourney(t, s, \"Helped\", steps) }\n\n" +
					"func valued(t *testing.T) { runJourney(t, s, \"Valued\", steps) }\n\nvar op = \"Orphan\"\n",
			},
			violating: map[string]string{
				"testdata/journeys/Orphan/01_read/request.http":      "GET / HTTP/1.1\n\n",
				"testdata/journeys/ResetOnly/setup.sql":              "select 1;\n",
				"testdata/journeys/ResetOnly/01_create/request.http": "POST /content/posts/main HTTP/1.1\n\n",
				"testdata/journeys/Unbuilt/01_read/request.http":     "GET / HTTP/1.1\n\n",
				"testdata/journeys/Renamed/01_read/request.http":     "GET / HTTP/1.1\n\n",
				"dynamic_test.go": "package e2e_test\n\nvar named = \"Known\"\n\n" +
					"func TestDynamic(t *testing.T) {\n" +
					"\tfor _, test := range tests {\n\t\trunJourney(t, s, test.journey, steps)\n\t}\n" +
					"\trunJourney(t, s, named, steps)\n" +
					"\trunJourneyUndeclared(t, s, \"Known\", steps)\n" +
					"\trunJourney(args())\n" +
					"\tshared := pick()\n\trunJourney(t, s, shared, steps)\n}\n\n" +
					"func renamedTest(t *testing.T) { runJourney(t, s, \"Renamed\", steps) }\n",
				"unbuilt_test.go": "package e2e_test\n\n" +
					"func TestUnbuilt(t *testing.T) { runJourney(t, s, \"Unbuilt\", steps) }\n",
				"testdata/journeys/Listed/01_read/request.http":    "GET / HTTP/1.1\n\n",
				"testdata/journeys/Commented/01_read/request.http": "GET / HTTP/1.1\n\n",
				"listed_test.go": "package e2e_test\n\n" +
					"func TestListed(t *testing.T) { runJourney(t, s, \"Listed\", steps) }\n",
				"commented_test.go": "package e2e_test\n\n" +
					"func TestCommented(t *testing.T) { runJourney(t, s, \"Commented\", steps) }\n",
				"fixture_lint_extra_test.go": "package e2e_test\n",
			},
			reported: []string{
				"testdata/journeys/Orphan/",
				"testdata/journeys/ResetOnly/01_create",
				"testdata/journeys/Unbuilt/",
				"testdata/journeys/Renamed/",
				"unbuilt_test.go is not in",
				"testdata/journeys/Listed/",
				"listed_test.go is not in",
				"testdata/journeys/Commented/",
				"commented_test.go is not in",
				"fixture_lint_extra_test.go is not in",
				"dynamic_test.go:7:",
				"dynamic_test.go:9:",
				"dynamic_test.go:10:",
				"dynamic_test.go:11:",
				"dynamic_test.go:13:",
			},
		},
		{
			name:    "test source names a production baseline subject",
			rule:    lintSourceBaselineSubjects,
			allowed: map[string]string{"relationships_test.go": "package e2e_test\n\nvar s = \"" + baseline + "\"\n"},
			violating: map[string]string{
				"grant_test.go": "package e2e_test\n\nvar s = \"" + baseline + "\"\n",
			},
		},
	})
}

func TestJourneyRegistrationsReportInSourceOrder(t *testing.T) {
	root := t.TempDir()
	var source strings.Builder
	source.WriteString("package e2e_test\n")
	for _, name := range strings.Split("ABCDEFGH", "") {
		source.WriteString("\nfunc Test" + name + "(t *testing.T) { runJourney(t, s, journey" + name + ", steps) }\n")
	}
	writeFixtures(t, root, map[string]string{
		"BUILD.bazel":   "go_test(\n    name = \"e2e_test\",\n    srcs = [\"order_test.go\"],\n)\n",
		"order_test.go": source.String(),
	})
	for range 20 {
		_, _, problems, err := journeyRegistrations(root)
		if err != nil {
			t.Fatal(err)
		}
		if len(problems) != 8 {
			t.Fatalf("want one problem per Test function, got %q", problems)
		}
		for index, problem := range problems {
			if line := ":" + strconv.Itoa(3+2*index) + ":"; !strings.Contains(problem, line) {
				t.Fatalf("problems not in source order: %q", problems)
			}
		}
	}
}
