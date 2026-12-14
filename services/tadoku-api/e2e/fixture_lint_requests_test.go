package e2e_test

import (
	"bufio"
	"bytes"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/golang-jwt/jwt/v4"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

var caseStatusPattern = regexp.MustCompile(`^([1-5][0-9][0-9])_`)

// lintRequestBodies checks golden cases, whose directory names their expected status; journey steps are checked
// by runRequestStep, which knows each step's status.
func lintRequestBodies(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if path.Base(name) != "request.http" || strings.HasPrefix(name, "journeys/") {
			return nil
		}
		want := 0
		if match := caseStatusPattern.FindStringSubmatch(path.Base(path.Dir(name))); match != nil {
			want, _ = strconv.Atoi(match[1])
		}
		if err := checkRequestBody(contents, want); err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", name, err))
		}
		return nil
	})
	return problems, err
}

// checkRequestBody requires a JSON request body unless the case expects the API to refuse the request with a 4xx.
func checkRequestBody(raw []byte, want int) error {
	request, err := http.ReadRequest(bufio.NewReader(bytes.NewReader(raw)))
	if err != nil {
		return fmt.Errorf("parse request: %w", err)
	}
	body, err := io.ReadAll(request.Body)
	if err != nil {
		return fmt.Errorf("read request body: %w", err)
	}
	if len(body) == 0 || (want >= 400 && want < 500) {
		return nil
	}
	mediaType, _, _ := mime.ParseMediaType(request.Header.Get("Content-Type"))
	if mediaType != "application/json" {
		return fmt.Errorf(
			"request body has Content-Type %q; request bodies are JSON unless the API refuses them",
			mediaType,
		)
	}
	if !json.Valid(body) {
		return fmt.Errorf("request body is not one JSON value; only a refused request may send one")
	}
	return nil
}

// checkReplays refuses an others replay that expects a write to succeed: replays share the step's state, so a
// member that should succeed at a write gets its own step.
func checkReplays(method string, others cast) error {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
	default:
		return nil
	}
	for _, who := range slices.Sorted(maps.Keys(others)) {
		if others[who] >= 200 && others[who] < 300 {
			return fmt.Errorf(
				"%s replay of %s expects %d; give a member that succeeds at a write its own step",
				who,
				method,
				others[who],
			)
		}
	}
	return nil
}

var fixtureTokenPattern = regexp.MustCompile(`eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*`)

var credentialBoundaries = []string{
	"Authentication/", "AuthenticationBranch/", "AuthzProxyProxyAdminCheck/", "OauthProxyTokenCheck/",
}

// lintRequestCredentials requires every fixture token to verify against the checked-in JWKS, each claim set to be
// signed by one key only and none to sign as a production baseline subject outside its cases, every golden request
// except 401 cases to send a user token, and every case whose name has a guest word to send the guest token. The
// credential boundaries (credentialBoundaries: the shared middleware, and the Oathkeeper callback that sends its own
// opaque secret) send missing, malformed or non-JWT credentials on purpose, so their 401 tokens may fail to verify
// and their cases need no user bearer token.
func lintRequestCredentials(root string) ([]string, error) {
	keys, err := readFixtureKeys(filepath.Join(root, "authentication.jwks.json"))
	if err != nil {
		return nil, err
	}
	parser := jwt.NewParser(jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}), jwt.WithoutClaimsValidation())
	keyFunc := func(token *jwt.Token) (any, error) {
		kid, _ := token.Header["kid"].(string)
		if key, ok := keys[kid]; ok {
			return key, nil
		}
		return nil, fmt.Errorf("kid %q is not in authentication.jwks.json", kid)
	}

	var problems []string
	signers := map[string]string{}
	err = walkFixtures(root, func(name string, contents []byte) error {
		boundary := slices.ContainsFunc(credentialBoundaries, func(prefix string) bool {
			return strings.HasPrefix(name, prefix)
		})
		refused := strings.HasPrefix(path.Base(path.Dir(name)), "401_")
		if name == "journeys/cast.json" {
			var tokens map[string]string
			if err := json.Unmarshal(contents, &tokens); err != nil {
				return fmt.Errorf("decode %s: %w", name, err)
			}
			for _, who := range slices.Sorted(maps.Keys(tokens)) {
				if _, err := parser.ParseWithClaims(tokens[who], jwt.MapClaims{}, keyFunc); err != nil {
					problems = append(problems, fmt.Sprintf("%s: %s's token does not verify: %v", name, who, err))
				}
			}
		}
		for _, raw := range fixtureTokenPattern.FindAllString(string(contents), -1) {
			claims := jwt.MapClaims{}
			token, err := parser.ParseWithClaims(raw, claims, keyFunc)
			if err != nil && boundary && refused {
				continue
			}
			if err != nil {
				problems = append(problems, fmt.Sprintf(
					"%s: token does not verify against authentication.jwks.json (%v); "+
						"sign a new one with the fixture recipe instead of editing claims", name, err))
				continue
			}
			delete(claims, "iat")
			delete(claims, "nbf")
			delete(claims, "exp")
			identity, err := json.Marshal(claims)
			if err != nil {
				return err
			}
			sub, _ := claims["sub"].(string)
			caseWords := "_" + path.Base(path.Dir(name)) + "_"
			if label, ok := baselineCaseLabels()[sub]; ok && !strings.Contains(caseWords, "_"+label+"_") {
				problems = append(problems, fmt.Sprintf(
					"%s: a token signs as production baseline subject %s outside a %s case; "+
						"only cases proving the baseline does not reach a test tenant act as it", name, sub, label))
			}
			kid, _ := token.Header["kid"].(string)
			if boundary && refused {
				continue
			}
			if first, ok := signers[string(identity)]; !ok {
				signers[string(identity)] = kid
			} else if first != kid {
				problems = append(problems, fmt.Sprintf(
					"%s: key %q signs the same claims as key %q; reuse the existing token", name, kid, first))
			}
		}

		_, label, _ := strings.Cut(path.Base(path.Dir(name)), "_")
		guestCase := slices.Contains(strings.Split(label, "_"), "guest")
		if path.Base(name) != "request.http" || strings.HasPrefix(name, "journeys/") ||
			!guestCase && (boundary || refused) {
			return nil
		}
		request, err := http.ReadRequest(bufio.NewReader(bytes.NewReader(contents)))
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: parse request: %v", name, err))
			return nil
		}
		scheme, raw, _ := strings.Cut(request.Header.Get("Authorization"), " ")
		claims := jwt.MapClaims{}
		if !strings.EqualFold(scheme, "Bearer") {
			problems = append(problems, fmt.Sprintf(
				"%s sends no bearer token; sign one and put it in request.http",
				name,
			))
		} else if _, err := parser.ParseWithClaims(raw, claims, keyFunc); err != nil {
			problems = append(problems, fmt.Sprintf("%s: bearer token does not verify: %v", name, err))
		} else if guestCase && claims["sub"] != "guest" {
			problems = append(problems, fmt.Sprintf(
				"%s names a guest case but signs as %v; send the signed guest token",
				name,
				claims["sub"],
			))
		} else if claims["type"] != "user" {
			problems = append(problems, fmt.Sprintf(
				"%s sends a %v token; golden cases send user-type (user or guest) tokens",
				name,
				claims["type"],
			))
		}
		return nil
	})
	return problems, err
}

// baselineCaseLabels maps each production baseline subject to the case-name word that marks a case proving its
// grant or ban does not reach a test tenant.
func baselineCaseLabels() map[string]string {
	ids := baselineSubjectIDs()
	return map[string]string{ids[0]: "production_admin", ids[1]: "production_ban"}
}

func readFixtureKeys(file string) (map[string]*rsa.PublicKey, error) {
	contents, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var jwks struct {
		Keys []map[string]string `json:"keys"`
	}
	if err := json.Unmarshal(contents, &jwks); err != nil {
		return nil, fmt.Errorf("decode %s: %w", file, err)
	}
	keys := make(map[string]*rsa.PublicKey, len(jwks.Keys))
	for _, jwk := range jwks.Keys {
		if keys[jwk["kid"]], err = parseRSAPublicJWK(jwk); err != nil {
			return nil, fmt.Errorf("%s key %q: %w", file, jwk["kid"], err)
		}
	}
	return keys, nil
}

// lintSessionCookies requires the journey seed behind every synthetic session cookie to store the cookie's SHA-256
// hex digest and name the raw value in a Test safety comment.
func lintSessionCookies(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		parts := strings.Split(name, "/")
		if len(parts) != 4 || parts[0] != "journeys" || parts[3] != "request.http" {
			return nil
		}
		request, err := http.ReadRequest(bufio.NewReader(bytes.NewReader(contents)))
		if err != nil {
			return fmt.Errorf("%s: parse request: %w", name, err)
		}
		session, err := request.Cookie("tadoku_session")
		if err != nil {
			return nil
		}
		cookie := session.Value
		seedName := path.Join(parts[0], parts[1], "setup.sql")
		seed, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(seedName)))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if !bytes.Contains(sqlCommentPattern.ReplaceAll(seed, nil), []byte(sha256Hex(cookie))) {
			problems = append(problems, fmt.Sprintf(
				"%s sends session cookie %s, but %s does not seed its SHA-256 hex digest",
				name,
				cookie,
				seedName,
			))
		}
		if !testSafetyCommentNames(string(seed), cookie) {
			problems = append(problems, fmt.Sprintf(
				"%s sends session cookie %s, but no -- Test safety: comment in %s names it",
				name,
				cookie,
				seedName,
			))
		}
		return nil
	})
	return problems, err
}

// testSafetyCommentNames reports whether a run of -- comment lines that starts with "Test safety:" contains value.
func testSafetyCommentNames(sql, value string) bool {
	var block strings.Builder
	inBlock := false
	for _, line := range strings.Split(sql+"\n", "\n") {
		comment, isComment := strings.CutPrefix(strings.TrimSpace(line), "--")
		switch {
		case isComment && strings.HasPrefix(strings.TrimSpace(comment), "Test safety:"):
			inBlock = true
			block.Reset()
			block.WriteString(comment)
		case isComment && inBlock:
			block.WriteString(comment)
		default:
			if inBlock && strings.Contains(block.String(), value) {
				return true
			}
			inBlock = false
		}
	}
	return false
}

// lintCastMembers keeps the signed cast in journeys/cast.json equal to castMembers.
func lintCastMembers(root string) ([]string, error) {
	contents, err := os.ReadFile(filepath.Join(root, "journeys", "cast.json"))
	if err != nil {
		return nil, err
	}
	var tokens map[member]string
	if err := json.Unmarshal(contents, &tokens); err != nil {
		return nil, fmt.Errorf("decode journeys/cast.json: %w", err)
	}
	var problems []string
	for _, who := range slices.Sorted(maps.Keys(tokens)) {
		if !slices.Contains(castMembers, who) {
			problems = append(problems, fmt.Sprintf("journeys/cast.json signs %q, which is not in castMembers", who))
		}
	}
	for _, who := range castMembers {
		if _, ok := tokens[who]; !ok {
			problems = append(problems, fmt.Sprintf(
				"castMembers lists %q, which journeys/cast.json does not sign",
				who,
			))
		}
	}
	return problems, nil
}

func sha256Hex(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

// checkPrimarySeed refuses a scenario seed for the primary role that names a test tenant: the primary role stands in
// for tadoku/prod, so test-tenant SQL belongs in setup.<role>.sql, where SeedTenant binds that role's tenant.
func checkPrimarySeed(seed []byte) error {
	for _, literal := range sqlStringPattern.FindAllSubmatch(sqlCommentPattern.ReplaceAll(seed, nil), -1) {
		if _, err := tenant.ParseTestTenant(string(literal[1])); err == nil {
			return fmt.Errorf("names test tenant %s; put its SQL in setup.<role>.sql", literal[1])
		}
	}
	return nil
}

var sqlStringPattern = regexp.MustCompile(`'([^']*)'`)
