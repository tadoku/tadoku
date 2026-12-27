package e2e_test

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	smtpinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/smtp"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type emailSMTP struct {
	listener net.Listener
	certDER  []byte
	config   smtpinfra.Config
	mu       sync.Mutex
	messages []string
	envelope []string
	attempts int
	reject   bool
	// Test safety: runs on the server goroutine after DATA and before the reply; set it before sending.
	beforeAccept func()
}

func emailSMTPServer(t *testing.T, reject bool) *emailSMTP {
	t.Helper()
	certServer := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	cert := certServer.TLS.Certificates[0]
	parsed, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		t.Fatal(err)
	}
	roots := x509.NewCertPool()
	roots.AddCert(parsed)
	certServer.Close()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	fixture := &emailSMTP{listener: listener, certDER: parsed.Raw, reject: reject, config: smtpinfra.Config{
		Address: listener.Addr().String(), Username: "fixture", Password: postgresconfig.NewSecret("fixture"),
		Sender:    "no-reply@tadoku.app",
		SourceARN: "arn:source", FromARN: "arn:from", ReturnPathARN: "arn:return", Timeout: time.Second,
		TLSConfig: &tls.Config{RootCAs: roots, ServerName: "example.com", MinVersion: tls.VersionTLS12},
	}}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go fixture.serve(conn, cert)
		}
	}()
	return fixture
}

func (s *emailSMTP) serve(conn net.Conn, cert tls.Certificate) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	peer := textproto.NewConn(conn)
	_ = peer.PrintfLine("220 fixture ESMTP")
	for {
		line, err := peer.ReadLine()
		if err != nil {
			return
		}
		switch {
		case strings.HasPrefix(line, "EHLO"):
			_, _ = io.WriteString(conn, "250-fixture\r\n250-STARTTLS\r\n250 AUTH PLAIN\r\n")
		case line == "STARTTLS":
			_ = peer.PrintfLine("220 go ahead")
			secured := tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12})
			if err := secured.Handshake(); err != nil {
				return
			}
			conn = secured
			peer = textproto.NewConn(conn)
		case strings.HasPrefix(line, "AUTH PLAIN"):
			_ = peer.PrintfLine("235 authenticated")
		case strings.HasPrefix(line, "MAIL FROM"), strings.HasPrefix(line, "RCPT TO"):
			s.mu.Lock()
			s.envelope = append(s.envelope, line)
			s.mu.Unlock()
			_ = peer.PrintfLine("250 ok")
		case line == "DATA":
			_ = peer.PrintfLine("354 data")
			raw, err := peer.ReadDotBytes()
			if err != nil {
				return
			}
			s.mu.Lock()
			s.attempts++
			reject := s.reject
			if !reject {
				s.messages = append(s.messages, string(raw))
			}
			beforeAccept := s.beforeAccept
			s.mu.Unlock()
			if beforeAccept != nil {
				beforeAccept()
			}
			if reject {
				_ = peer.PrintfLine("451 temporarily unavailable")
			} else {
				_ = peer.PrintfLine("250 Ok fixture-message-id")
			}
		case line == "QUIT":
			_ = peer.PrintfLine("221 bye")
			return
		default:
			_ = peer.PrintfLine("500 unexpected command")
		}
	}
}

func TestWorkerBinarySendsProductionEmail(t *testing.T) {
	serialtest.Require(t, "a worker outside a scenario")
	api.reset(t, "")
	fixture := emailSMTPServer(t, false)
	renderer := emailRendererServer(t)
	certFile := filepath.Join(t.TempDir(), "smtp.pem")
	cert := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: fixture.certDER})
	if err := os.WriteFile(certFile, cert, 0600); err != nil {
		t.Fatal(err)
	}

	ctx := tenant.WithKey(t.Context(), tenant.Production())
	service := emailService()
	id := writeEmail(t, ctx, service, recoveryMail())

	startWorkerBinary(
		t,
		renderer.url,
		"WORKER_EMAIL_ENABLED=true",
		"WORKER_EMAIL_ADDRESS="+fixture.config.Address,
		"WORKER_EMAIL_USERNAME="+fixture.config.Username,
		"WORKER_EMAIL_PASSWORD="+fixture.config.Password.Reveal(),
		"WORKER_EMAIL_SOURCE_ARN="+fixture.config.SourceARN,
		"WORKER_EMAIL_FROM_ARN="+fixture.config.FromARN,
		"WORKER_EMAIL_RETURN_PATH_ARN="+fixture.config.ReturnPathARN,
		"SSL_CERT_FILE="+certFile,
	)
	if failed := waitForWorker(t, api, tenant.Production().String()); failed != 0 {
		t.Fatalf("worker failed %d jobs", failed)
	}

	delivery := findEmail(t, ctx, service, id).Delivery
	sent, ok := delivery.(email.Sent)
	if !ok || sent.ProviderMessageID != "fixture-message-id" {
		t.Errorf("delivery=%T %+v, want sent with the SMTP fixture's message ID", delivery, delivery)
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if len(fixture.messages) != 1 {
		t.Fatalf("SMTP received %d messages, want one recovery email", len(fixture.messages))
	}
	headers, err := textproto.NewReader(bufio.NewReader(strings.NewReader(fixture.messages[0]))).ReadMIMEHeader()
	if err != nil {
		t.Fatal(err)
	}
	if got, want := headers.Get("Message-ID"), fmt.Sprintf("<%s@tadoku.app>", id); got != want {
		t.Errorf("Message-ID=%q want %q", got, want)
	}
	if got, want := headers.Get("Subject"), "Rendered account.recovery"; got != want {
		t.Errorf("Subject=%q want %q", got, want)
	}
}

func TestEmailWorkerDelivery(t *testing.T) {
	serialtest.Require(t, "a worker outside a scenario")
	for _, tc := range []struct {
		name                        string
		enabled, production, reject bool
		status                      string
		attempts                    int
	}{
		{"disabled production", false, true, false, "held", 0},
		{"disabled test", false, false, false, "held", 0},
		{"enabled test", true, false, false, "held", 0},
		{"enabled production", true, true, false, "sent", 1},
		{"SMTP recovers after 30 seconds", true, true, true, "sent", 4},
		{"final SMTP failure", true, true, true, "failed", 5},
	} {
		t.Run(tc.name, func(t *testing.T) {
			api.reset(t, "")
			fixture := emailSMTPServer(t, tc.reject)
			synctest.Test(t, func(t *testing.T) {
				serialtest.Require(t, "a worker outside a scenario")
				ownerPool := bubbleOwnerPool(t)
				pool := bubbleAppPool(t, nil)

				var sender email.Sender
				if tc.enabled {
					var err error
					sender, err = smtpinfra.New(fixture.config)
					if err != nil {
						t.Fatal(err)
					}
				}
				service := email.NewService(email.NewRepository(pool), sender, emailRendering)
				key := tenant.Production()
				if !tc.production {
					key, _ = tenant.Parse("e2e/email-worker")
					if _, err := ownerPool.Exec(t.Context(),
						"insert into tenants(key, kind) values ($1, 'test')",
						key.String()); err != nil {
						t.Fatal(err)
					}
					defer func() {
						_, _ = ownerPool.Exec(context.Background(), "delete from tenants where key=$1", key.String())
					}()
				}
				start := timex.Now(t.Context())
				clock := timex.NewClock(start)
				baseCtx := timex.WithClock(t.Context(), clock)
				ctx := tenant.WithKey(baseCtx, key)
				id := writeEmailWithPool(t, ctx, pool, service, recoveryMail())
				scope, _ := jobqueue.AllTenantsExcept(jobqueue.WorkerComponent)
				if !tc.production {
					scope, _ = jobqueue.OnlyTenant(key)
				}
				deps := workerDependencies(t, pool)
				deps.Email = service
				application, err := worker.NewApplication(deps, worker.Config{
					Scope:           scope,
					Concurrency:     1,
					ShutdownTimeout: time.Second,
					Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
				})
				if err != nil {
					t.Fatal(err)
				}
				workerCtx, cancel := context.WithCancel(baseCtx)
				done := make(chan error, 1)
				go func() { done <- application.Run(workerCtx) }()
				defer func() {
					cancel()
					if err := <-done; err != nil {
						t.Error(err)
					}
				}()
				var lastWait time.Duration
				deadline := time.Now().Add(12 * time.Second)
				for {
					synctest.Wait()
					var status, state string
					var attempts int
					var next time.Time
					err := ownerPool.QueryRow(ctx,
						`select e.status, j.state, j.attempts, j.next_attempt_at
						from emails e
						join jobs j on j.tenant = e.tenant
						  and j.payload->>'email_id' = e.id::text
						where e.id = $1`,
						id).Scan(&status, &state, &attempts, &next)
					if err != nil {
						t.Fatal(err)
					}
					if state == "completed" || state == "failed" {
						if status != tc.status {
							t.Fatalf("delivery=%s after %d attempts, want %s", status, attempts, tc.status)
						}
						break
					}
					if tc.reject && attempts < tc.attempts && status != "pending" {
						t.Fatalf("email terminal before final attempt: status=%s attempts=%d", status, attempts)
					}
					if time.Now().After(deadline) {
						t.Fatalf("delivery timeout status=%s job=%s attempts=%d", status, state, attempts)
					}
					if tc.reject && state == "pending" {
						if tc.status == "failed" && attempts == 4 && next.After(clock.Now()) {
							lastWait = next.Sub(clock.Now())
						}
						clock.Set(next)
						if tc.status == "sent" && next.After(start.Add(30*time.Second)) {
							fixture.mu.Lock()
							fixture.reject = false
							fixture.mu.Unlock()
						}
					}
					time.Sleep(500 * time.Millisecond)
				}
				if tc.status == "failed" &&
					(lastWait < 150*time.Second-time.Microsecond || lastWait > 5*time.Minute+time.Microsecond) {
					t.Errorf("wait before fifth SMTP attempt = %v, want 150–300 seconds", lastWait)
				}
				cancel()
				if err := <-done; err != nil {
					t.Fatal(err)
				}
				done <- nil
				row, err := service.Find(ctx, id)
				if err != nil {
					t.Fatal(err)
				}
				if tc.status == "sent" {
					sent, ok := row.Delivery.(email.Sent)
					if !ok || sent.At.IsZero() || sent.ProviderMessageID != "fixture-message-id" {
						t.Fatalf("delivery=%+v", row.Delivery)
					}
				}
				if tc.status == "failed" {
					failed, ok := row.Delivery.(email.Failed)
					if !ok || failed.Error == "" {
						t.Fatalf("delivery=%+v", row.Delivery)
					}
				}
				resent := 0
				err = service.Send(ctx, id)
				if tc.status == "failed" {
					if err == nil {
						t.Fatal("resending the failed email to the rejecting server returned nil")
					}
					resent = 1
					after, err := service.Find(ctx, id)
					if err != nil {
						t.Fatal(err)
					}
					if after.Delivery != row.Delivery {
						t.Errorf("non-final resend changed delivery=%+v want %+v", after.Delivery, row.Delivery)
					}
				} else if err != nil {
					t.Fatal(err)
				}

				fixture.mu.Lock()
				attempts := fixture.attempts
				messages := append([]string(nil), fixture.messages...)
				envelope := append([]string(nil), fixture.envelope...)
				fixture.mu.Unlock()
				if attempts != tc.attempts+resent {
					t.Errorf("SMTP attempts=%d want %d", attempts, tc.attempts+resent)
				}
				if tc.status == "sent" {
					want := slices.Repeat([]string{
						"MAIL FROM:<no-reply@tadoku.app>", "RCPT TO:<reader@example.test>",
					}, tc.attempts)
					if !slices.Equal(envelope, want) {
						t.Errorf("SMTP envelope=%q want %q", envelope, want)
					}
					message, err := textproto.NewReader(bufio.NewReader(strings.NewReader(messages[0]))).ReadMIMEHeader()
					if err != nil {
						t.Fatal(err)
					}
					for header, want := range map[string]string{"From": "no-reply@tadoku.app",
						"To":                    "reader@example.test",
						"X-SES-SOURCE-ARN":      "arn:source",
						"X-SES-FROM-ARN":        "arn:from",
						"X-SES-RETURN-PATH-ARN": "arn:return",
						"Message-ID": fmt.Sprintf("<%s@tadoku.app>",
							id)} {
						if message.Get(header) != want {
							t.Errorf("header %s=%q want %q", header, message.Get(header), want)
						}
					}
				}
			})
		})
	}
}

func TestEmailGuessedJobTenant(t *testing.T) {
	api.reset(t, "")
	fixture := emailSMTPServer(t, false)
	sender, err := smtpinfra.New(fixture.config)
	if err != nil {
		t.Fatal(err)
	}
	service := email.NewService(email.NewRepository(api.db.AppPool), sender, emailRendering)
	productionCtx := tenant.WithKey(t.Context(), tenant.Production())
	id := writeEmail(t, productionCtx, service, recoveryMail())
	key, _ := tenant.Parse("e2e/email-guess")
	if _, err := api.db.Pool.Exec(t.Context(),
		"insert into tenants(key, kind) values ($1, 'test')",
		key.String()); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = api.db.Pool.Exec(context.Background(), "delete from tenants where key=$1", key.String())
	}()
	if err := service.Send(tenant.WithKey(t.Context(), key), id); err != nil {
		t.Fatal(err)
	}
	row, err := service.Find(productionCtx, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := row.Delivery.(email.Pending); !ok {
		t.Errorf("guessed job changed production row: %T", row.Delivery)
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if fixture.attempts != 0 {
		t.Errorf("guessed job made %d SMTP attempts", fixture.attempts)
	}
}

func TestEmailDeliveryAfterSettlement(t *testing.T) {
	api.reset(t, "")
	fixture := emailSMTPServer(t, false)
	config := fixture.config
	config.Timeout = 5 * time.Second
	sender, err := smtpinfra.New(config)
	if err != nil {
		t.Fatal(err)
	}
	service := email.NewService(email.NewRepository(api.db.AppPool), sender, emailRendering)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	id := writeEmail(t, ctx, service, recoveryMail())

	started, settled := make(chan struct{}), make(chan struct{})
	fixture.mu.Lock()
	fixture.beforeAccept = func() {
		close(started)
		defer close(settled)
		tag, err := api.db.Pool.Exec(ctx, `update jobs
			set state = 'failed', attempts = 5, failed_at = now(), last_error = 'lease_expired'
			where tenant = $1
			  and payload->>'email_id' = $2`,
			tenant.Production().String(),
			id.String())
		if err != nil || tag.RowsAffected() != 1 {
			t.Errorf("fail send job: %s error=%v", tag, err)
			return
		}
		if err := service.ReconcileFailures(ctx, jobqueue.AttemptsExhausted); err != nil {
			t.Errorf("reconcile: %v", err)
			return
		}
		if row, err := service.Find(ctx, id); err != nil || row.Delivery != (email.Failed{Error: "lease_expired"}) {
			t.Errorf("settled before acceptance: delivery=%+v error=%v", row.Delivery, err)
		}
	}
	fixture.mu.Unlock()

	err = service.Send(ctx, id)
	select {
	case <-started:
		<-settled
	default:
	}
	if err != nil {
		t.Fatal(err)
	}

	row, err := service.Find(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	sent, ok := row.Delivery.(email.Sent)
	if !ok || sent.At.IsZero() || sent.ProviderMessageID != "fixture-message-id" {
		t.Errorf("delivery after settlement=%+v, want sent with the provider message ID", row.Delivery)
	}
}

func TestEmailReplayResendsFailedEmail(t *testing.T) {
	api.reset(t, "")
	fixture := emailSMTPServer(t, false)
	sender, err := smtpinfra.New(fixture.config)
	if err != nil {
		t.Fatal(err)
	}
	service := email.NewService(email.NewRepository(api.db.AppPool), sender, emailRendering)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	id := writeEmail(t, ctx, service, recoveryMail())

	var jobID int64
	err = api.db.Pool.QueryRow(ctx, `update jobs
		set state = 'failed', attempts = 5, failed_at = now(), last_error = 'handler_error'
		where tenant = 'tadoku/prod'
		  and payload->>'email_id' = $1
		returning id`,
		id.String()).Scan(&jobID)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.ReconcileFailures(ctx, jobqueue.AttemptsExhausted); err != nil {
		t.Fatal(err)
	}
	if row, err := service.Find(ctx, id); err != nil || row.Delivery != (email.Failed{Error: "handler_error"}) {
		t.Fatalf("settled delivery=%+v error=%v", row.Delivery, err)
	}

	queue := jobqueue.NewService(jobqueue.NewRepository(api.db.AppPool))
	replayID, err := worker.Replay(ctx, api.db.AppPool, queue, jobID, "operator", "SMTP repaired")
	if err != nil {
		t.Fatal(err)
	}

	scope, _ := jobqueue.AllTenantsExcept(jobqueue.WorkerComponent)
	application := emailWorker(t, service, api.db.AppPool, scope)
	workerCtx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() { done <- application.Run(workerCtx) }()
	stopped := false
	stop := func() {
		if stopped {
			return
		}
		stopped = true
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	defer stop()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var state string
		err := api.db.Pool.QueryRow(ctx, "select state from jobs where id = $1", replayID).Scan(&state)
		if err != nil {
			t.Fatal(err)
		}
		if state == "completed" || state == "failed" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("replay job state=%s after 10s", state)
		}
		time.Sleep(20 * time.Millisecond)
	}
	stop()

	row, err := service.Find(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	sent, ok := row.Delivery.(email.Sent)
	if !ok || sent.ProviderMessageID != "fixture-message-id" {
		t.Errorf("replayed delivery=%+v, want sent with the provider message ID", row.Delivery)
	}
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	if len(fixture.messages) != 1 {
		t.Errorf("replay delivered %d messages, want 1", len(fixture.messages))
	}
}
