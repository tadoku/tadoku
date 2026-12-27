package e2e_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

func TestContestRegistrationEditWaitingPastContestEndIsRefused(t *testing.T) {
	const journey = "testdata/journeys/ContestRegistrationFrozenAfterEnd"
	lastSecond := time.Date(2026, 9, 30, 23, 59, 59, 0, time.UTC)

	resetJourney(t, api, journey)
	tokens, err := loadCast([]step{{as: user}})
	if err != nil {
		t.Fatal(err)
	}
	request := readHTTPRequest(t, journey+"/01_remove_language_after_end")
	authorize(request, user, tokens)
	checkMidnightWait(t, request, lastSecond, "select 1 from users where id = $1 for update", http.StatusForbidden)
	checkVerifyGolden(t, api, journey+"/03_logs_and_registration_kept")
}

func TestCreateContestWaitingPastRegistrationEndIsRefused(t *testing.T) {
	const directory = "testdata/CreateContest/400_member_registration_ended_yesterday"
	resetJourney(t, api, directory)
	request := readHTTPRequest(t, directory)
	lastSecond := time.Date(2026, 9, 11, 23, 59, 59, 0, time.UTC)
	checkMidnightWait(t, request, lastSecond, "select 1 from users where id = $1 for key share", http.StatusBadRequest)
}

func checkMidnightWait(t *testing.T, request *http.Request, lastSecond time.Time, query string, status int) {
	t.Helper()
	holder := holdRow(t, query, readerUserID)

	theWorld(t, lastSecond, func() {
		served := make(chan *httptest.ResponseRecorder, 1)
		finished := make(chan struct{})
		go func() {
			defer close(finished)
			response := httptest.NewRecorder()
			api.handler.ServeHTTP(response, request)
			served <- response
		}()
		// Test safety: releasing the row and waiting for the request here keeps it inside this scope on every path,
		// including a failed lock wait.
		defer func() {
			_ = holder.Rollback(context.Background())
			<-finished
		}()

		waitForLockWaiters(t, 1, served)
		timex.Advance(time.Second)
		if err := holder.Commit(t.Context()); err != nil {
			t.Fatal(err)
		}
		requireBody(t, <-served, status, "")
	})
}
