package email

import "testing"

func TestAllowedRecoveryURL(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		url     string
		allowed bool
	}{
		{"https://account.tadoku.app/recovery", true},
		{"https://alice.preview.tadoku.app/recovery", true},
		{"https://alice.tadoku.app/recovery", false},
		{"https://account.tadoku.dev.lab/recovery", false},
		{"https://alice.account.tadoku.dev.lab/recovery", false},
		{"https://account.tadoku.lab/recovery", true},
		{"https://alice.tadoku.lab/recovery", true},
		{"https://alice.account.tadoku.lab/recovery", true},
		{"https://alice.other.tadoku.lab/recovery", false},
		{"https://a.b.account.tadoku.lab/recovery", false},
		{"https://a.b.c.preview.tadoku.lab/recovery", false},
		{"https://account.tadoku.lab.evil.test/recovery", false},
		{"http://account.tadoku.lab/recovery", false},
	} {
		if got := allowedRecoveryURL(tc.url); got != tc.allowed {
			t.Errorf("allowedRecoveryURL(%q) = %v, want %v", tc.url, got, tc.allowed)
		}
	}
}
