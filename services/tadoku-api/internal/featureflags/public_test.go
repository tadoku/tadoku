package featureflags

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

func TestEvaluatePublicReturnsAllowlistedDecisionForAuthenticatedUser(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	if !decisions.ReleaseWebv3 {
		t.Error("decisions.ReleaseWebv3 = false, want true")
	}
	if !slices.ContainsFunc(provider.requests, func(request EvaluationRequest) bool {
		return request.FlagKey == ReleaseWebv3.Key()
	}) {
		t.Errorf("provider.requests = %v, want a request for %q", provider.requests, ReleaseWebv3.Key())
	}
}

func TestEvaluatePublicTreatsGuestAsAnonymous(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	observer := &recordingObserver{}
	evaluator := NewEvaluator(provider, observer)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Actor{})

	if decisions.ReleaseWebv3 {
		t.Error("decisions.ReleaseWebv3 = true, want false")
	}
	if len(provider.requests) != 0 {
		t.Errorf("len(provider.requests) = %d, want 0", len(provider.requests))
	}
	index := slices.IndexFunc(observer.observations, func(observation Observation) bool {
		return observation.Flag == ReleaseWebv3
	})
	if index < 0 {
		t.Fatalf("observer.observations = %v, want an observation for ReleaseWebv3", observer.observations)
	}
	if observer.observations[index].Reason != EvaluationReasonAnonymous {
		t.Errorf(
			"observer.observations[index].Reason = %v, want %v",
			observer.observations[index].Reason,
			EvaluationReasonAnonymous,
		)
	}
	if observer.observations[index].Err {
		t.Error("observer.observations[index].Err = true, want false")
	}
}

func TestEvaluatePublicUsesSafeDefaultWhenProviderFails(t *testing.T) {
	provider := &fakeProvider{err: errors.New("provider unavailable")}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	if decisions.ReleaseWebv3 {
		t.Error("decisions.ReleaseWebv3 = true, want false")
	}
}
