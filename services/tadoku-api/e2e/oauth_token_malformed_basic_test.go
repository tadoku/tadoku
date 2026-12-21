package e2e_test

import (
	"encoding/base64"
	"net/http"
	"net/url"
	"testing"
)

// TestOAuthTokenMalformedBasicClientID checks that a malformed HTTP Basic token request which still names an app
// whose owner has oauth-apps on answers 401 invalid_client, not 404, while an unnamed request in the same flag
// setup answers 404.
func TestOAuthTokenMalformedBasicClientID(t *testing.T) {
	g := startOAuthGateway(t)
	owner := g.user(true)
	ownerCookie := g.signIn(owner)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	_, bot := g.clientID("Bot")

	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {"x"},
		"redirect_uri":  {botRedirect},
		"code_verifier": {rfc7636Verifier},
	}

	g.token("unnamed while guests have the flag off", "", "", form, 404)

	badSecret := base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(bot) + ":%zz"))
	g.token("malformed Basic secret still names the app", "", "Basic "+badSecret, form, 401,
		`"error":"invalid_client"`)

	noColon := base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(bot)))
	withFormID := changed(form, "client_id="+bot)
	g.token("broken Basic keeps form client_id", "", "Basic "+noColon, withFormID, 401,
		`"error":"invalid_client"`)

	g.tokenBody("unreadable Basic keeps form client_id", "",
		http.Header{"Authorization": {"Basic !!!"}}, withFormID.Encode(), 401, `"error":"invalid_client"`)
}
