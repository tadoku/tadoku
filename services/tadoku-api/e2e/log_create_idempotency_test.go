package e2e_test

import (
	"context"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

// Two creates with one idempotency key reach the API together, as a browser's retry can overtake a slow first
// request. Both answer with the same log, and its side effects happen once.
func TestLogCreateConcurrentRetriesMakeOneLog(t *testing.T) {
	serialtest.Require(t, "uuid.SetRand")
	const journey = "testdata/journeys/LogCreateIdempotency"

	uuid.SetRand(rand.New(rand.NewSource(1)))
	t.Cleanup(func() { uuid.SetRand(nil) })
	resetJourney(t, api, journey)
	tokens, err := loadCast([]step{{as: user}})
	if err != nil {
		t.Fatal(err)
	}
	create := func() *http.Request {
		request := readHTTPRequest(t, journey+"/01_create")
		authorize(request, user, tokens)
		return request
	}
	holder := holdRow(t, "select 1 from users where id = $1 for update", readerUserID)

	var responses []*httptest.ResponseRecorder
	theWorld(t, fixtureInstant, func() {
		first, firstFinished := serveScoringAsync(create())
		second, secondFinished := serveScoringAsync(create())
		// Test safety: releasing the row and waiting for both requests here keeps them inside this scope on every
		// path, including a failed lock wait.
		defer func() {
			_ = holder.Rollback(context.Background())
			<-firstFinished
			<-secondFinished
		}()

		waitForLockWaiters(t, 2, first)
		if err := holder.Commit(t.Context()); err != nil {
			t.Fatal(err)
		}
		responses = []*httptest.ResponseRecorder{<-first, <-second}
		for _, read := range []string{"owner_logs", "contest_events"} {
			directory := "testdata/LogCreateConcurrentRetries/" + read
			checkHTTPGolden(t, scoringEnabledHandler, directory, http.StatusOK, *updateGoldens)
		}
	})

	for _, response := range responses {
		checkRecordedHTTPGolden(t, create(), response, journey+"/01_create", http.StatusOK, false,
			func(body string) string { return body })
	}
}
