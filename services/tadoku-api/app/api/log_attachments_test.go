package api

import (
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestValidateDetachReason(t *testing.T) {
	t.Parallel()

	const wantText = "reason must be valid UTF-8 without a NUL character"

	for _, test := range []struct {
		name   string
		reason string
		want   string
	}{
		{name: "NUL in reason", reason: "detach\x00", want: wantText},
		{name: "invalid UTF-8 in reason", reason: "detach\xff", want: wantText},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			err := validateDetachReason(test.reason)
			if errx.KindOf(err) != errx.InvalidInput {
				t.Errorf("validateDetachReason() error kind = %v, want invalid input", errx.KindOf(err))
			}
			if err == nil || err.Error() != test.want {
				t.Errorf("validateDetachReason() error = %v, want %q", err, test.want)
			}
		})
	}

	for _, reason := range []string{
		"",
		"moderation note",
		strings.Repeat("x", 2000),
		"  padded reason  ",
	} {
		if err := validateDetachReason(reason); err != nil {
			t.Errorf("validateDetachReason(%q) = %v, want nil", reason, err)
		}
	}
}
