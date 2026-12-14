package main

import "testing"

func TestLoadConfigIdentityCookieDomain(t *testing.T) {
	t.Setenv("API_SCORING_ENGINE_ENABLED", "false")
	t.Setenv("API_JWKS", "http://jwks.test")
	t.Setenv("API_OATHKEEPER_AUTHZ_TOKEN", "callback-token")
	t.Setenv("API_VALKEY_URL", "redis://valkey:6379")
	for key, value := range map[string]string{
		"HOST": "localhost", "DATABASE": "tadoku", "USER": "tadoku", "PASSWORD": "synthetic", "SSLMODE": "disable",
	} {
		t.Setenv("API_POSTGRES_"+key, value)
	}

	for domain, allowed := range map[string]bool{
		"tadoku.app":     true,
		"tadoku.lab":     true,
		"tadoku.dev.lab": false,
		"example.com":    false,
	} {
		t.Setenv("API_IDENTITY_COOKIE_DOMAIN", domain)
		if _, err := loadConfig(); (err == nil) != allowed {
			t.Errorf("IdentityCookieDomain %q: error=%v, want allowed %v", domain, err, allowed)
		}
	}
}
