package e2e_test

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/jackc/pgx/v5"
)

type recoveryWriteDelay struct {
	delay  time.Duration
	writes int
}

func (d *recoveryWriteDelay) TraceQueryStart(
	ctx context.Context,
	_ *pgx.Conn,
	data pgx.TraceQueryStartData,
) context.Context {
	if strings.HasPrefix(data.SQL, "-- name: CreateRecoveryToken :") {
		d.writes++
		time.Sleep(d.delay)
	}
	return ctx
}

func (*recoveryWriteDelay) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func TestIdentityRecoveryProcessingTime(t *testing.T) {
	t.Parallel()
	jwks := publishedJWKS(t)
	for _, tc := range []struct {
		name  string
		delay time.Duration
		want  time.Duration
	}{
		{"below padding floor", 100 * time.Millisecond, 300 * time.Millisecond},
		{"above padding floor", 800 * time.Millisecond, 800 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newIdentityScenario(t)
			synctest.Test(t, func(t *testing.T) {
				delay := &recoveryWriteDelay{delay: tc.delay}
				handler := newBubbleRouter(t, delay, jwks)
				for _, email := range []string{"reader@example.test", "unknown@example.test"} {
					request := newIdentityRequest(
						t, "", "POST", "/identity/recovery",
						`{"email":"`+email+`","return_to":"`+recoverySettingsURL+`"}`, "", nil,
					)
					started := time.Now()
					response := s.serveWith(t, handler, "identity-a", guest, request)
					elapsed := time.Since(started)
					requireRecoveryAccepted(t, response)

					want := 300 * time.Millisecond
					if email == "reader@example.test" {
						want = tc.want
					}
					if elapsed != want {
						t.Errorf("%s elapsed=%s, want %s", email, elapsed, want)
					}
					t.Logf("%s processing delay=%s elapsed=%s", email, tc.delay, elapsed)
				}
				if delay.writes != 1 {
					t.Errorf("delayed %d recovery writes, want one known-account write", delay.writes)
				}
			})
			requireRecoveryWrites(t, s.tenant(t, "identity-a").String(), 1)
		})
	}
}

func TestIdentityRecoveryMinimumDelay(t *testing.T) {
	t.Parallel()
	s := newIdentityScenario(t)
	for _, email := range []string{"reader@example.test", "unknown@example.test"} {
		request := newIdentityRequest(
			t, "", "POST", "/identity/recovery",
			`{"email":"`+email+`","return_to":"`+recoverySettingsURL+`"}`, "", nil,
		)
		started := time.Now()
		response := s.serve(t, "identity-a", guest, request)
		elapsed := time.Since(started)
		if elapsed < 300*time.Millisecond {
			t.Errorf("%s elapsed=%s, want at least 300ms", email, elapsed)
		}
		t.Logf("real-clock %s elapsed=%s", email, elapsed)
		requireRecoveryAccepted(t, response)
	}
	requireRecoveryWrites(t, s.tenant(t, "identity-a").String(), 1)
}
