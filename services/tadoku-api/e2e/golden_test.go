package e2e_test

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

var fixtureInstant = time.Date(2026, 9, 12, 12, 0, 0, 0, time.UTC)
var updateGoldens = flag.Bool("update-goldens", false, "rewrite golden.http files from actual responses; review the diff before committing")

const goldenSourceRootEnv = "TADOKU_GOLDEN_SOURCE_ROOT"

func APITestName(operation string, status int, description ...string) string {
	return fmt.Sprintf("%s/%d_%s", operation, status, strings.Join(description, "_"))
}

type implementation struct {
	name     string
	handler  http.Handler
	uuidSeed *int64
}

func (i implementation) uuidReader() io.Reader {
	if i.uuidSeed != nil {
		return rand.New(rand.NewSource(*i.uuidSeed))
	}
	return io.MultiReader(io.LimitReader(repeatingByteReader(0x11), 16), rand.New(rand.NewSource(1)))
}

type repeatingByteReader byte

func (r repeatingByteReader) Read(buffer []byte) (int, error) {
	for i := range buffer {
		buffer[i] = byte(r)
	}
	return len(buffer), nil
}

// scenarioContext gives one scenario its own business clock and UUID stream; every request and worker of the scenario
// derives its context from it.
func scenarioContext(t *testing.T, clock *timex.Clock, ids io.Reader) context.Context {
	t.Helper()
	return uuidx.WithSource(timex.WithClock(t.Context(), clock), ids)
}

func runCase(t *testing.T, s *suite, name string, want int, impl implementation) {
	runCaseAt(t, s, name, want, fixtureInstant, impl)
}

func runCaseAt(t *testing.T, s *suite, name string, want int, businessTime time.Time, impl implementation) {
	t.Helper()
	dir := filepath.Join("testdata", name)
	t.Run(impl.name, func(t *testing.T) {
		s.reset(t, dir)

		ctx := scenarioContext(t, timex.NewClock(businessTime), impl.uuidReader())
		request := readHTTPRequest(t, dir).WithContext(ctx)
		checkHTTPResponseGolden(t, impl.handler, request, dir, want, *updateGoldens)
	})
}

func checkHTTPGolden(t *testing.T, handler http.Handler, directory string, wantStatus int, update bool) {
	t.Helper()
	checkHTTPResponseGolden(t, handler, readHTTPRequest(t, directory), directory, wantStatus, update)
}

func readHTTPRequest(t *testing.T, directory string) *http.Request {
	t.Helper()

	input, err := os.ReadFile(filepath.Join(directory, "request.http"))
	if err != nil {
		t.Fatalf("read request: %v", err)
	}
	request, err := http.ReadRequest(bufio.NewReader(bytes.NewReader(input)))
	if err != nil {
		t.Fatalf("parse request: %v", err)
	}
	return request
}

func checkHTTPResponseGolden(t *testing.T, handler http.Handler, request *http.Request, directory string, wantStatus int, update bool) {
	t.Helper()
	defer request.Body.Close()

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	unchanged := func(text string) string { return text }
	checkRecordedHTTPGolden(t, request, recorder, directory, wantStatus, update, unchanged)
}

// checkRecordedHTTPGolden compares a served response with the directory's golden after normalize, which maps
// scenario-generated tenant keys to their stable aliases.
func checkRecordedHTTPGolden(
	t *testing.T,
	request *http.Request,
	recorder *httptest.ResponseRecorder,
	directory string,
	wantStatus int,
	update bool,
	normalize func(string) string,
) {
	t.Helper()
	response := recorder.Result()
	defer response.Body.Close()

	got, err := formatHTTPGolden(request, recorder)
	if err != nil {
		t.Fatalf("format response: %v", err)
	}

	goldenPath, err := goldenFilePath(directory, "golden.http", *updateGoldens)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := reconcileHTTPGolden(goldenPath, normalize(got), response.StatusCode, wantStatus, update)
	if err != nil {
		t.Error(err)
		return
	}
	if updated {
		fmt.Fprintf(os.Stderr, "rewrote HTTP golden %s\n", goldenPath)
	}
}

func goldenFilePath(directory, name string, update bool) (string, error) {
	if !update {
		return filepath.Join(directory, name), nil
	}

	root := os.Getenv(goldenSourceRootEnv)
	if !filepath.IsAbs(root) {
		return "", fmt.Errorf("%s must be an absolute path to services/tadoku-api/e2e/testdata", goldenSourceRootEnv)
	}
	relative, err := filepath.Rel("testdata", directory)
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("golden directory %q is outside testdata", directory)
	}

	return filepath.Join(root, relative, name), nil
}

func reconcileHTTPGolden(path, got string, gotStatus, wantStatus int, update bool) (bool, error) {
	if gotStatus != wantStatus {
		return false, fmt.Errorf("HTTP status=%d, want %d", gotStatus, wantStatus)
	}
	return reconcileGolden(path, got, update)
}

// reconcileGolden compares got with the golden at path, or with update writes it there, creating a missing golden.
func reconcileGolden(path, got string, update bool) (bool, error) {
	want, err := os.ReadFile(path)
	if err != nil && (!update || !errors.Is(err, os.ErrNotExist)) {
		return false, fmt.Errorf("read golden: %w", err)
	}
	if update {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return false, fmt.Errorf("create golden directory: %w", err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			return false, fmt.Errorf("write golden: %w", err)
		}
		return true, nil
	}
	if got != string(want) {
		return false, fmt.Errorf("golden %s differs\n--- got ---\n%s\n--- want ---\n%s", path, got, want)
	}

	return false, nil
}

func formatHTTPGolden(request *http.Request, recorder *httptest.ResponseRecorder) (string, error) {
	response := recorder.Result()
	if http.StatusText(response.StatusCode) == "" {
		response.Status = ""
	}
	if response.ContentLength == -1 {
		response.ContentLength = int64(recorder.Body.Len())
	}

	dump, err := httputil.DumpResponse(response, true)
	if err != nil {
		return "", err
	}

	return fmt.Sprintf(">>> %s %s\n%s", request.Method, request.RequestURI, strings.ReplaceAll(string(dump), "\r\n", "\n")), nil
}

func TestFormatHTTPGolden(t *testing.T) {
	tests := []struct {
		name      string
		status    int
		headers   http.Header
		body      string
		want      string
		wantError bool
	}{
		{
			name:    "body and repeated headers",
			status:  http.StatusOK,
			headers: http.Header{"Set-Cookie": {"a=1", "b=2"}},
			body:    "ok",
			want:    "HTTP/1.1 200 OK\nContent-Length: 2\nContent-Type: text/plain; charset=utf-8\nSet-Cookie: a=1\nSet-Cookie: b=2\n\nok",
		},
		{
			name:   "empty error",
			status: http.StatusBadRequest,
			want:   "HTTP/1.1 400 Bad Request\nContent-Length: 0\n\n",
		},
		{
			name:   "unknown status text",
			status: 499,
			want:   "HTTP/1.1 499 status code 499\nContent-Length: 0\n\n",
		},
		{
			name:   "no content",
			status: http.StatusNoContent,
			want:   "HTTP/1.1 204 No Content\n\n",
		},
		{
			name:   "not modified",
			status: http.StatusNotModified,
			want:   "HTTP/1.1 304 Not Modified\n\n",
		},
		{
			name:    "explicit keep alive",
			status:  http.StatusOK,
			headers: http.Header{"Connection": {"keep-alive"}},
			body:    "ok",
			want:    "HTTP/1.1 200 OK\nContent-Length: 2\nConnection: keep-alive\nContent-Type: text/plain; charset=utf-8\n\nok",
		},
		{
			name:    "explicit close",
			status:  http.StatusOK,
			headers: http.Header{"Connection": {"close"}},
			body:    "ok",
			want:    "HTTP/1.1 200 OK\nContent-Length: 2\nConnection: close\nContent-Type: text/plain; charset=utf-8\n\nok",
		},
		{
			name:    "declared length",
			status:  http.StatusOK,
			headers: http.Header{"Content-Length": {"2"}},
			body:    "ok",
			want:    "HTTP/1.1 200 OK\nContent-Length: 2\nContent-Type: text/plain; charset=utf-8\n\nok",
		},
		{
			name:      "incorrect declared length",
			status:    http.StatusOK,
			headers:   http.Header{"Content-Length": {"5"}},
			body:      "ok",
			wantError: true,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "/", nil)
			recorder := httptest.NewRecorder()
			for name, values := range test.headers {
				for _, value := range values {
					recorder.Header().Add(name, value)
				}
			}
			if test.body != "" {
				recorder.Header().Set("Content-Type", "text/plain; charset=utf-8")
			}
			recorder.WriteHeader(test.status)
			if test.body != "" {
				recorder.WriteString(test.body)
			}
			t.Cleanup(func() { recorder.Result().Body.Close() })

			got, err := formatHTTPGolden(request, recorder)
			if test.wantError {
				if err == nil {
					t.Fatalf("format response succeeded with an incorrect declared length: %q", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("format response: %v", err)
			}

			want := ">>> GET /\n" + test.want
			if got != want {
				t.Errorf("HTTP golden=%q, want %q", got, want)
			}
		})
	}
}

func TestImplementationUUIDReaderUsesFreshSeededStreams(t *testing.T) {
	seed := int64(7)
	impl := implementation{uuidSeed: &seed}

	first := make([]byte, 32)
	second := make([]byte, 32)
	if _, err := io.ReadFull(impl.uuidReader(), first); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(impl.uuidReader(), second); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatal("fresh readers with the same seed produced different UUID bytes")
	}
	if bytes.Equal(first[:16], first[16:]) {
		t.Fatal("seeded UUID stream repeated bytes for distinct IDs")
	}
}

func TestReconcileHTTPGolden(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, "golden.http")
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	t.Run("updates existing fixture", func(t *testing.T) {
		updated, err := reconcileHTTPGolden(path, "new", http.StatusOK, http.StatusOK, true)
		if err != nil {
			t.Fatal(err)
		}
		if !updated {
			t.Error("golden was not reported as updated")
		}
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != "new" {
			t.Errorf("golden=%q, want %q", got, "new")
		}
	})

	t.Run("comparison never overwrites", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "golden.http")
		if err := os.WriteFile(path, []byte("new"), 0o644); err != nil {
			t.Fatal(err)
		}

		updated, err := reconcileHTTPGolden(path, "mismatch", http.StatusOK, http.StatusOK, false)
		if err == nil {
			t.Fatal("mismatched golden comparison succeeded")
		}
		if updated {
			t.Error("comparison reported an update")
		}
		got, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if string(got) != "new" {
			t.Errorf("golden=%q, want %q", got, "new")
		}
	})

	t.Run("unexpected status never overwrites", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "golden.http")
		if err := os.WriteFile(path, []byte("new"), 0o644); err != nil {
			t.Fatal(err)
		}

		updated, err := reconcileHTTPGolden(path, "unexpected", http.StatusBadRequest, http.StatusOK, true)
		if err == nil {
			t.Fatal("unexpected status succeeded")
		}
		if updated {
			t.Error("unexpected status reported an update")
		}
		got, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if string(got) != "new" {
			t.Errorf("golden=%q, want %q", got, "new")
		}
	})

	t.Run("missing fixture fails comparison", func(t *testing.T) {
		missing := filepath.Join(directory, "missing.http")
		if _, err := reconcileHTTPGolden(missing, "new", http.StatusOK, http.StatusOK, false); err == nil {
			t.Fatal("missing golden comparison succeeded")
		}
		if _, statErr := os.Stat(missing); !os.IsNotExist(statErr) {
			t.Fatalf("missing golden stat error=%v, want not exist", statErr)
		}
	})

	t.Run("update records a fixture in a missing directory", func(t *testing.T) {
		missing := filepath.Join(directory, "03_cache_keys", "verify.json")
		if _, err := reconcileGolden(missing, "[]\n", true); err != nil {
			t.Fatal(err)
		}
		if got, err := os.ReadFile(missing); err != nil || string(got) != "[]\n" {
			t.Errorf("recorded golden=%q, %v, want %q", got, err, "[]\n")
		}
	})

	t.Run("update records a missing fixture", func(t *testing.T) {
		missing := filepath.Join(directory, "recorded.http")
		updated, err := reconcileHTTPGolden(missing, "new", http.StatusOK, http.StatusOK, true)
		if err != nil {
			t.Fatal(err)
		}
		if !updated {
			t.Error("recorded golden was not reported as updated")
		}
		if got, err := os.ReadFile(missing); err != nil || string(got) != "new" {
			t.Errorf("recorded golden=%q, %v, want %q", got, err, "new")
		}
	})
}

func TestGoldenFilePathUsesSourceRootForUpdates(t *testing.T) {
	root := t.TempDir()
	t.Setenv(goldenSourceRootEnv, root)

	got, err := goldenFilePath(filepath.Join("testdata", "Operation", "200_case"), "golden.http", true)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(root, "Operation", "200_case", "golden.http")
	if got != want {
		t.Errorf("golden path=%q, want %q", got, want)
	}
}
