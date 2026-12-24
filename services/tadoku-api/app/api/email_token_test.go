package api_test

import (
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestAuthenticateEmailReaderUnavailableWithoutTokens(t *testing.T) {
	t.Parallel()

	_, err := api.New(api.Dependencies{}).AuthenticateEmailReader(t.Context(), "anything")
	if errx.KindOf(err) != errx.Unavailable {
		t.Errorf("AuthenticateEmailReader without tokens = %v, want unavailable", err)
	}
}
