package featureflags

import (
	"context"
	"errors"
	"maps"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

var syntheticFlag = BooleanFlag{key: "synthetic-flag", safeDefault: true}

type fakeProvider struct {
	result   ProviderResult
	err      error
	evaluate func(EvaluationRequest) (ProviderResult, error)
	requests []EvaluationRequest
	contexts []context.Context
}

func (p *fakeProvider) EvaluateBoolean(ctx context.Context, request EvaluationRequest) (ProviderResult, error) {
	p.requests = append(p.requests, request)
	p.contexts = append(p.contexts, ctx)
	if p.evaluate != nil {
		return p.evaluate(request)
	}
	return p.result, p.err
}

type recordingObserver struct {
	observations []Observation
}

func (o *recordingObserver) ObserveEvaluation(observation Observation) {
	o.observations = append(o.observations, observation)
}

func TestEvaluatorUsesOnlyStableSubjectAndAllowlistedContext(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "MATCH_EVALUATION_REASON"}}
	observer := &recordingObserver{}
	evaluator := NewEvaluator(provider, observer)
	subject := uuid.New()

	enabled := evaluator.Boolean(context.Background(), syntheticFlag, identity.Account(subject))

	if !enabled {
		t.Error("enabled = false, want true")
	}
	if len(provider.requests) != 1 {
		t.Fatalf("len(provider.requests) = %d, want 1", len(provider.requests))
	}
	if provider.requests[0].FlagKey != "synthetic-flag" {
		t.Errorf("provider.requests[0].FlagKey = %q, want %q", provider.requests[0].FlagKey, "synthetic-flag")
	}
	if want := subject.String(); provider.requests[0].EntityID != want {
		t.Errorf("provider.requests[0].EntityID = %v, want %v", provider.requests[0].EntityID, want)
	}
	if want := map[string]string{"authenticated": "true"}; !maps.Equal(provider.requests[0].Context, want) {
		t.Errorf("provider.requests[0].Context = %v, want %v", provider.requests[0].Context, want)
	}
	if _, ok := provider.requests[0].Context["email"]; ok {
		t.Errorf("provider.requests[0].Context = %v, want no key %q", provider.requests[0].Context, "email")
	}
	if _, ok := provider.requests[0].Context["display_name"]; ok {
		t.Errorf("provider.requests[0].Context = %v, want no key %q", provider.requests[0].Context, "display_name")
	}
	if len(observer.observations) != 1 {
		t.Fatalf("len(observer.observations) = %d, want 1", len(observer.observations))
	}
	if observer.observations[0].Reason != EvaluationReasonMatch {
		t.Errorf(
			"observer.observations[0].Reason = %v, want %v",
			observer.observations[0].Reason,
			EvaluationReasonMatch,
		)
	}
	if observer.observations[0].Source != EvaluationSourceProvider {
		t.Errorf(
			"observer.observations[0].Source = %v, want %v",
			observer.observations[0].Source,
			EvaluationSourceProvider,
		)
	}
}

func TestEvaluatorAsksProviderInCallersTenant(t *testing.T) {
	key, err := tenant.Parse("e2e/flipt-0123abcd")
	if err != nil {
		t.Fatal(err)
	}
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match"}}
	evaluator := NewEvaluator(provider, nil)

	evaluator.Boolean(tenant.WithKey(context.Background(), key), syntheticFlag, identity.Account(uuid.New()))

	if len(provider.contexts) != 1 {
		t.Fatalf("len(provider.contexts) = %d, want 1", len(provider.contexts))
	}
	if got, ok := tenant.FromContext(provider.contexts[0]); !ok || got != key {
		t.Errorf("tenant.FromContext(provider.contexts[0]) = %v, %v, want %v, true", got, ok, key)
	}
}

func TestEvaluatorPreservesNamedTargetingAndStickyEntity(t *testing.T) {
	targetedSubject := uuid.New()
	otherSubject := uuid.New()
	provider := &fakeProvider{evaluate: func(request EvaluationRequest) (ProviderResult, error) {
		return ProviderResult{
			Enabled: request.EntityID == targetedSubject.String(),
			Reason:  "match",
		}, nil
	}}
	evaluator := NewEvaluator(provider, nil)
	targetedUser, otherUser := identity.Account(targetedSubject), identity.Account(otherSubject)

	for range 3 {
		if !evaluator.Boolean(context.Background(), syntheticFlag, targetedUser) {
			t.Error("evaluator.Boolean(context.Background(), syntheticFlag, targetedUser) = false, want true")
		}
	}
	if evaluator.Boolean(context.Background(), syntheticFlag, otherUser) {
		t.Error("evaluator.Boolean(context.Background(), syntheticFlag, otherUser) = true, want false")
	}

	if len(provider.requests) != 4 {
		t.Fatalf("len(provider.requests) = %d, want 4", len(provider.requests))
	}
	for _, request := range provider.requests[:3] {
		if want := targetedSubject.String(); request.EntityID != want {
			t.Errorf("request.EntityID = %v, want %v", request.EntityID, want)
		}
	}
	if want := otherSubject.String(); provider.requests[3].EntityID != want {
		t.Errorf("provider.requests[3].EntityID = %v, want %v", provider.requests[3].EntityID, want)
	}
}

func TestEvaluatorUsesRegistryDefaultForUnsafeStates(t *testing.T) {
	tests := []struct {
		name         string
		provider     BooleanProvider
		ctx          func() context.Context
		actor        identity.Actor
		flag         BooleanFlag
		wantReason   EvaluationReason
		wantError    bool
		asksProvider bool
	}{
		{
			name:       "anonymous cold start",
			provider:   &fakeProvider{},
			ctx:        context.Background,
			flag:       syntheticFlag,
			wantReason: EvaluationReasonAnonymous,
		},
		{
			name:       "provider not initialized",
			ctx:        context.Background,
			actor:      identity.Account(uuid.New()),
			flag:       syntheticFlag,
			wantReason: EvaluationReasonProviderError,
			wantError:  true,
		},
		{
			name:         "empty provider missing flag",
			provider:     &fakeProvider{err: ErrFlagNotFound},
			ctx:          context.Background,
			actor:        identity.Account(uuid.New()),
			flag:         syntheticFlag,
			wantReason:   EvaluationReasonNotFound,
			asksProvider: true,
		},
		{
			name:         "malformed provider response",
			provider:     &fakeProvider{err: ErrInvalidResponse},
			ctx:          context.Background,
			actor:        identity.Account(uuid.New()),
			flag:         syntheticFlag,
			wantReason:   EvaluationReasonInvalidResponse,
			wantError:    true,
			asksProvider: true,
		},
		{
			name:         "provider outage",
			provider:     &fakeProvider{err: errors.New("connection refused")},
			ctx:          context.Background,
			actor:        identity.Account(uuid.New()),
			flag:         syntheticFlag,
			wantReason:   EvaluationReasonProviderError,
			wantError:    true,
			asksProvider: true,
		},
		{
			name:         "provider deadline",
			provider:     &fakeProvider{err: context.DeadlineExceeded},
			ctx:          context.Background,
			actor:        identity.Account(uuid.New()),
			flag:         syntheticFlag,
			wantReason:   EvaluationReasonCanceled,
			wantError:    true,
			asksProvider: true,
		},
		{
			name:       "unknown flag",
			provider:   &fakeProvider{result: ProviderResult{Enabled: true}},
			ctx:        context.Background,
			actor:      identity.Account(uuid.New()),
			flag:       BooleanFlag{},
			wantReason: EvaluationReasonInvalidFlag,
			wantError:  true,
		},
		{
			name:       "canceled",
			provider:   &fakeProvider{result: ProviderResult{Enabled: true}},
			ctx:        canceledContext,
			actor:      identity.Account(uuid.New()),
			flag:       syntheticFlag,
			wantReason: EvaluationReasonCanceled,
			wantError:  true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			observer := &recordingObserver{}
			evaluator := NewEvaluator(tt.provider, observer)

			got, want := evaluator.Boolean(tt.ctx(), tt.flag, tt.actor), tt.flag.SafeDefault()
			if got != want {
				t.Errorf("evaluator.Boolean(tt.ctx(), tt.flag, tt.actor) = %v, want %v", got, want)
			}
			if len(observer.observations) != 1 {
				t.Fatalf("len(observer.observations) = %d, want 1", len(observer.observations))
			}
			if observer.observations[0].Reason != tt.wantReason {
				t.Errorf(
					"observer.observations[0].Reason = %v, want %v",
					observer.observations[0].Reason,
					tt.wantReason,
				)
			}
			if observer.observations[0].Source != EvaluationSourceDefault {
				t.Errorf(
					"observer.observations[0].Source = %v, want %v",
					observer.observations[0].Source,
					EvaluationSourceDefault,
				)
			}
			if observer.observations[0].Err != tt.wantError {
				t.Errorf("observer.observations[0].Err = %v, want %v", observer.observations[0].Err, tt.wantError)
			}
			if fake, ok := tt.provider.(*fakeProvider); ok && (len(fake.requests) > 0) != tt.asksProvider {
				t.Errorf("len(fake.requests) = %d, want requests %v", len(fake.requests), tt.asksProvider)
			}
		})
	}
}

func TestEvaluatorMarksLastKnownGoodDecisionAsStale(t *testing.T) {
	provider := &fakeProvider{result: ProviderResult{Enabled: true, Reason: "match", Stale: true}}
	observer := &recordingObserver{}
	evaluator := NewEvaluator(provider, observer)

	if !evaluator.Boolean(context.Background(), syntheticFlag, identity.Account(uuid.New())) {
		t.Error(
			"evaluator.Boolean(context.Background(), syntheticFlag, identity.Account(uuid.New())) = false, want true",
		)
	}
	if len(observer.observations) != 1 {
		t.Fatalf("len(observer.observations) = %d, want 1", len(observer.observations))
	}
	if observer.observations[0].Source != EvaluationSourceStaleCache {
		t.Errorf(
			"observer.observations[0].Source = %v, want %v",
			observer.observations[0].Source,
			EvaluationSourceStaleCache,
		)
	}
}

func canceledContext() context.Context {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	return ctx
}
