package featureflags

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

func TestEvaluatePublicReturnsAllowlistedDecisionForAuthenticatedUser(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	assert.True(t, decisions.ReleaseWebV3)
	require.Len(t, provider.requests, 1)
	assert.Equal(t, ReleaseWebV3.Key(), provider.requests[0].FlagKey)
}

func TestEvaluatePublicTreatsGuestAsAnonymous(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	observer := &recordingObserver{}
	evaluator := NewEvaluator(provider, observer)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Actor{})

	assert.False(t, decisions.ReleaseWebV3)
	assert.Empty(t, provider.requests)
	require.Len(t, observer.observations, 1)
	assert.Equal(t, EvaluationReasonAnonymous, observer.observations[0].Reason)
	assert.False(t, observer.observations[0].Err)
}

func TestEvaluatePublicUsesSafeDefaultWhenProviderFails(t *testing.T) {
	provider := &fakeProvider{err: errors.New("provider unavailable")}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	assert.False(t, decisions.ReleaseWebV3)
}
