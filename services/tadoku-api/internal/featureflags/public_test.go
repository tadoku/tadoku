package featureflags

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

func TestEvaluatePublicReturnsAllowlistedDecisionForAuthenticatedUser(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	if !decisions.ReleaseWebV3 {
		t.Error("decisions.ReleaseWebV3 = false, want true")
	}
	if len(provider.requests) != 1 {
		t.Fatalf("len(provider.requests) = %d, want 1", len(provider.requests))
	}
	if want := ReleaseWebV3.Key(); provider.requests[0].FlagKey != want {
		t.Errorf("provider.requests[0].FlagKey = %v, want %v", provider.requests[0].FlagKey, want)
	}
}

func TestEvaluatePublicTreatsGuestAsAnonymous(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	observer := &recordingObserver{}
	evaluator := NewEvaluator(provider, observer)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Actor{})

	if decisions.ReleaseWebV3 {
		t.Error("decisions.ReleaseWebV3 = true, want false")
	}
	if len(provider.requests) != 0 {
		t.Errorf("len(provider.requests) = %d, want 0", len(provider.requests))
	}
	if len(observer.observations) != 1 {
		t.Fatalf("len(observer.observations) = %d, want 1", len(observer.observations))
	}
	if observer.observations[0].Reason != EvaluationReasonAnonymous {
		t.Errorf(
			"observer.observations[0].Reason = %v, want %v",
			observer.observations[0].Reason,
			EvaluationReasonAnonymous,
		)
	}
	if observer.observations[0].Err {
		t.Error("observer.observations[0].Err = true, want false")
	}
}

func TestEvaluatePublicUsesSafeDefaultWhenProviderFails(t *testing.T) {
	provider := &fakeProvider{err: errors.New("provider unavailable")}
	evaluator := NewEvaluator(provider, nil)

	decisions := evaluator.EvaluatePublic(context.Background(), identity.Account(uuid.New()))

	if decisions.ReleaseWebV3 {
		t.Error("decisions.ReleaseWebV3 = true, want false")
	}
}
