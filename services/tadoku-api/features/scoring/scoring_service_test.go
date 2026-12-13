package scoring

import (
	"math"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"

	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestEvaluateSelectsAndCombinesRules(t *testing.T) {
	baseFirst := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	baseLater := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	modifierOne := uuid.MustParse("33333333-3333-4333-8333-333333333333")
	modifierTwo := uuid.MustParse("44444444-4444-4444-8444-444444444444")
	ruleSetID := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
	rules := []Rule{
		{
			ID:           modifierTwo,
			Priority:     40,
			Stackable:    true,
			ActivityID:   1,
			UnitKey:      "pages",
			LanguageCode: "jpn",
			Tag:          "book",
			Source:       SourceAmount,
			Rate:         3,
		},
		{
			ID:         baseLater,
			Priority:   30,
			ActivityID: 1,
			Source:     SourceAmount,
			Rate:       9,
		},
		{
			ID:         baseFirst,
			Priority:   10,
			ActivityID: 1,
			Source:     SourceAmount,
			Rate:       2,
		},
		{
			ID:         modifierOne,
			Priority:   5,
			Stackable:  true,
			ActivityID: 1,
			Source:     SourceAmount,
			Rate:       .5,
		},
		{
			Priority:     50,
			Stackable:    true,
			ActivityID:   1,
			LanguageCode: "eng",
			Source:       SourceAmount,
			Rate:         100,
		},
		{
			Priority:   60,
			Stackable:  true,
			ActivityID: 2,
			Source:     SourceAmount,
			Rate:       100,
		},
		{
			Priority:   70,
			Stackable:  true,
			ActivityID: 1,
			UnitKey:    "sentences",
			Source:     SourceAmount,
			Rate:       100,
		},
		{
			Priority:   80,
			Stackable:  true,
			ActivityID: 1,
			Tag:        "video",
			Source:     SourceAmount,
			Rate:       100,
		},
	}
	original := append([]Rule(nil), rules...)
	amount := float32(10)

	estimate, matched, err := evaluate(scoringInput{
		activityID:   1,
		unitKey:      "pages",
		languageCode: "jpn",
		tags:         []string{"book"},
		amount:       &amount,
	}, RuleSet{
		ID:    ruleSetID,
		Rules: rules,
	})
	if err != nil {
		t.Fatalf("evaluate: %v", err)
	}
	if !matched {
		t.Fatal("evaluate did not report a match")
	}
	if estimate.Score != 30 {
		t.Errorf("score = %v, want 30", estimate.Score)
	}
	if estimate.RuleSetID == nil || *estimate.RuleSetID != ruleSetID {
		t.Errorf("rule set ID = %v, want %v", estimate.RuleSetID, ruleSetID)
	}
	wantRules := []logscore.AppliedRule{
		{
			RuleID: baseFirst,
			Rate:   2,
		},
		{
			RuleID: modifierOne,
			Rate:   .5,
		},
		{
			RuleID: modifierTwo,
			Rate:   3,
		},
	}
	if !reflect.DeepEqual(estimate.Rules, wantRules) {
		t.Errorf("applied rules = %#v, want %#v", estimate.Rules, wantRules)
	}
	if !reflect.DeepEqual(rules, original) {
		t.Errorf("evaluate mutated source rules: got %#v, want %#v", rules, original)
	}
}

func TestEvaluateSourceValuesAndUnmatchedResult(t *testing.T) {
	amount := float32(12)
	duration := int32(90)
	tests := []struct {
		name       string
		input      scoringInput
		rule       Rule
		wantScore  float32
		wantSource Source
		matched    bool
	}{
		{
			name: "amount takes precedence over duration",
			input: scoringInput{
				activityID:      1,
				languageCode:    "jpn",
				amount:          &amount,
				durationSeconds: &duration,
			},
			rule: Rule{
				ActivityID: 1,
				Source:     SourceAmount,
				Rate:       2,
			},
			wantScore:  24,
			wantSource: SourceAmount,
			matched:    true,
		},
		{
			name: "duration converts seconds to minutes",
			input: scoringInput{
				activityID:      2,
				languageCode:    "jpn",
				durationSeconds: &duration,
			},
			rule: Rule{
				ActivityID: 2,
				Source:     SourceDurationMinutes,
				Rate:       2,
			},
			wantScore:  3,
			wantSource: SourceDurationMinutes,
			matched:    true,
		},
		{
			name: "modifier without base has zero score and nil provenance",
			input: scoringInput{
				activityID:   1,
				languageCode: "jpn",
				amount:       &amount,
			},
			rule: Rule{
				Stackable:  true,
				ActivityID: 1,
				Source:     SourceAmount,
				Rate:       2,
			},
			wantSource: SourceAmount,
		},
		{
			name: "zero rate is valid",
			input: scoringInput{
				activityID:   1,
				languageCode: "jpn",
				amount:       &amount,
			},
			rule: Rule{
				ActivityID: 1,
				Source:     SourceAmount,
				Rate:       0,
			},
			wantSource: SourceAmount,
			matched:    true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			estimate, matched, err := evaluate(tt.input, RuleSet{Rules: []Rule{tt.rule}})
			if err != nil {
				t.Fatalf("evaluate: %v", err)
			}
			if matched != tt.matched {
				t.Errorf("matched = %v, want %v", matched, tt.matched)
			}
			if estimate.Score != tt.wantScore || estimate.Source != tt.wantSource {
				t.Errorf("estimate = %#v, want score %v source %q", estimate, tt.wantScore, tt.wantSource)
			}
			if !tt.matched && (estimate.RuleSetID != nil || len(estimate.Rules) != 0) {
				t.Errorf("unmatched provenance = %#v, want nil rule set and no rules", estimate)
			}
		})
	}
}

func TestEvaluateRejectsInvalidRuleSets(t *testing.T) {
	amount := float32(1)
	valid := Rule{
		Priority:   1,
		ActivityID: 1,
		Source:     SourceAmount,
		Rate:       1,
	}
	tests := []struct {
		name  string
		rules []Rule
	}{
		{
			name:  "duplicate priority",
			rules: []Rule{valid, valid},
		},
		{
			name: "invalid activity",
			rules: []Rule{{
				Priority:   1,
				ActivityID: 0,
				Source:     SourceAmount,
				Rate:       1,
			}},
		},
		{
			name: "invalid source",
			rules: []Rule{{
				Priority:   1,
				ActivityID: 1,
				Source:     "other",
				Rate:       1,
			}},
		},
		{
			name: "negative rate",
			rules: []Rule{{
				Priority:   1,
				ActivityID: 1,
				Source:     SourceAmount,
				Rate:       -1,
			}},
		},
		{
			name: "non-finite rate",
			rules: []Rule{{
				Priority:   1,
				ActivityID: 1,
				Source:     SourceAmount,
				Rate:       float32(math.NaN()),
			}},
		},
		{
			name: "invalid nonmatching rule",
			rules: []Rule{
				{
					Priority:   1,
					ActivityID: 2,
					Source:     SourceAmount,
					Rate:       1,
				},
				{
					Priority:   2,
					ActivityID: 1,
					Source:     "other",
					Rate:       1,
				},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, _, err := evaluate(scoringInput{
				activityID:   1,
				languageCode: "jpn",
				amount:       &amount,
			}, RuleSet{Rules: tt.rules})
			if err == nil {
				t.Fatal("evaluate returned nil error")
			}
		})
	}
}

func TestEvaluateRejectsInvalidInput(t *testing.T) {
	zero := float32(0)
	negativeDuration := int32(-1)
	tests := []struct {
		name  string
		input scoringInput
	}{
		{
			name: "invalid activity",
			input: scoringInput{
				activityID:   0,
				languageCode: "jpn",
				amount:       floatPointerForTest(1),
			},
		},
		{
			name: "missing language",
			input: scoringInput{
				activityID: 1,
				amount:     floatPointerForTest(1),
			},
		},
		{
			name: "invalid amount",
			input: scoringInput{
				activityID:   1,
				languageCode: "jpn",
				amount:       &zero,
			},
		},
		{
			name: "invalid duration",
			input: scoringInput{
				activityID:      1,
				languageCode:    "jpn",
				durationSeconds: &negativeDuration,
			},
		},
		{
			name: "missing value",
			input: scoringInput{
				activityID:   1,
				languageCode: "jpn",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, _, err := evaluate(tt.input, RuleSet{})
			if err == nil {
				t.Fatal("evaluate returned nil error")
			}
		})
	}
}

func floatPointerForTest(value float32) *float32 { return &value }

func stringPointerForTest(value string) *string { return &value }

func TestValidatePreviewRejectsInvalidAmountAndUnit(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name       string
		parameters PreviewParameters
		want       string
	}{
		{
			name: "zero amount",
			parameters: PreviewParameters{
				ActivityID:   1,
				LanguageCode: "eng",
				Amount:       floatPointerForTest(0),
				UnitKey:      stringPointerForTest("pages"),
			},
			want: "amount must be positive and finite",
		},
		{
			name: "amount without unit",
			parameters: PreviewParameters{
				ActivityID:   1,
				LanguageCode: "eng",
				Amount:       floatPointerForTest(10),
			},
			want: "amount and unit_key must be supplied together",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidatePreview(tt.parameters)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != tt.want {
				t.Errorf(
					"ValidatePreview() error = %v (%v), want invalid input %q",
					err,
					errx.KindOf(err),
					tt.want,
				)
			}
		})
	}
}

func TestNormalizeTagsCountsCharactersNotBytes(t *testing.T) {
	t.Parallel()

	exactLimit := strings.Repeat("あ", 50)
	overLimit := strings.Repeat("あ", 51)

	got, err := normalizeTags([]string{exactLimit})
	if err != nil {
		t.Fatalf("normalizeTags(%q): %v", exactLimit, err)
	}
	if len(got) != 1 || got[0] != exactLimit {
		t.Errorf("normalizeTags(%q) = %#v, want [%q]", exactLimit, got, exactLimit)
	}

	_, err = normalizeTags([]string{overLimit})
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != "tag exceeds maximum length of 50 characters" {
		t.Errorf(
			"normalizeTags(%q) error = %v (%v), want invalid input %q",
			overLimit,
			err,
			errx.KindOf(err),
			"tag exceeds maximum length of 50 characters",
		)
	}
}

func TestNormalizeLogInputRejectsLanguageCodeOutsideRuneLimit(t *testing.T) {
	t.Parallel()

	service := NewService(nil, false, nil)
	const want = "language_code must be 1 to 10 characters"
	exactLimit := strings.Repeat("あ", 10)
	overLimit := strings.Repeat("あ", 11)

	got, err := service.NormalizeLogInput(logscore.Input{
		ActivityID:   1,
		LanguageCode: exactLimit,
	})
	if err != nil {
		t.Fatalf("NormalizeLogInput(%q): %v", exactLimit, err)
	}
	if got.LanguageCode != exactLimit {
		t.Errorf("LanguageCode = %q, want %q", got.LanguageCode, exactLimit)
	}

	_, err = service.NormalizeLogInput(logscore.Input{
		ActivityID:   1,
		LanguageCode: overLimit,
	})
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
		t.Errorf(
			"NormalizeLogInput(%q) error = %v (%v), want invalid input %q",
			overLimit,
			err,
			errx.KindOf(err),
			want,
		)
	}
}

func TestNormalizeLogInputRejectsInvalidUTF8AndNUL(t *testing.T) {
	t.Parallel()

	service := NewService(nil, false, nil)
	const wantLanguage = "language_code must be valid UTF-8 without a NUL character"
	const wantTag = "tag must be valid UTF-8 without a NUL character"

	for _, test := range []struct {
		name  string
		input logscore.Input
		want  string
	}{
		{
			name: "NUL language_code",
			input: logscore.Input{
				ActivityID:   1,
				LanguageCode: "en\x00",
			},
			want: wantLanguage,
		},
		{
			name: "invalid UTF-8 language_code",
			input: logscore.Input{
				ActivityID:   1,
				LanguageCode: "en\xff",
			},
			want: wantLanguage,
		},
		{
			name: "NUL tag",
			input: logscore.Input{
				ActivityID:   1,
				LanguageCode: "eng",
				Tags:         []string{"book\x00"},
			},
			want: wantTag,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := service.NormalizeLogInput(test.input)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf(
					"NormalizeLogInput error = %v (%v), want invalid input %q",
					err,
					errx.KindOf(err),
					test.want,
				)
			}
		})
	}
}

func TestNormalizeTagsRejectsInvalidUTF8AndNUL(t *testing.T) {
	t.Parallel()

	const want = "tag must be valid UTF-8 without a NUL character"
	for _, test := range []struct {
		name string
		tags []string
	}{
		{name: "NUL", tags: []string{"book\x00"}},
		{name: "invalid UTF-8", tags: []string{"book\xff"}},
		{name: "NUL among valid", tags: []string{"manga", "book\x00"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := normalizeTags(test.tags)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf(
					"normalizeTags error = %v (%v), want invalid input %q",
					err,
					errx.KindOf(err),
					want,
				)
			}
		})
	}
}

func TestValidatePreviewRejectsInvalidUTF8AndNULTags(t *testing.T) {
	t.Parallel()

	const want = "tag must be valid UTF-8 without a NUL character"
	for _, test := range []struct {
		name string
		tags []string
	}{
		{name: "NUL", tags: []string{"book\x00"}},
		{name: "invalid UTF-8", tags: []string{"book\xff"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := ValidatePreview(PreviewParameters{
				ActivityID:   1,
				LanguageCode: "eng",
				Amount:       floatPointerForTest(10),
				UnitKey:      stringPointerForTest("pages"),
				Tags:         test.tags,
			})
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf(
					"ValidatePreview error = %v (%v), want invalid input %q",
					err,
					errx.KindOf(err),
					want,
				)
			}
		})
	}
}

func TestValidatePreviewLanguageCode(t *testing.T) {
	t.Parallel()

	valid := PreviewParameters{
		ActivityID:   1,
		LanguageCode: "eng",
		Amount:       floatPointerForTest(10),
		UnitKey:      stringPointerForTest("pages"),
	}
	if err := ValidatePreview(valid); err != nil {
		t.Fatalf("ValidatePreview(valid) = %v, want nil", err)
	}

	exactLimit := strings.Repeat("あ", 10)
	if err := ValidatePreview(PreviewParameters{
		ActivityID:   1,
		LanguageCode: exactLimit,
		Amount:       floatPointerForTest(10),
		UnitKey:      stringPointerForTest("pages"),
	}); err != nil {
		t.Fatalf("ValidatePreview(exact rune limit) = %v, want nil", err)
	}

	for _, test := range []struct {
		name         string
		languageCode string
		want         string
	}{
		{
			name:         "too long",
			languageCode: strings.Repeat("あ", 11),
			want:         "language_code must be 1 to 10 characters",
		},
		{
			name:         "NUL",
			languageCode: "en\x00",
			want:         "language_code must be valid UTF-8 without a NUL character",
		},
		{
			name:         "invalid UTF-8",
			languageCode: "en\xff",
			want:         "language_code must be valid UTF-8 without a NUL character",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := ValidatePreview(PreviewParameters{
				ActivityID:   1,
				LanguageCode: test.languageCode,
				Amount:       floatPointerForTest(10),
				UnitKey:      stringPointerForTest("pages"),
			})
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf(
					"ValidatePreview(%q) error = %v (%v), want invalid input %q",
					test.languageCode,
					err,
					errx.KindOf(err),
					test.want,
				)
			}
		})
	}
}

func TestNormalizeDraftRulesRejectsInvalidUTF8AndNUL(t *testing.T) {
	t.Parallel()

	languages := []domainlanguages.Language{{Code: "eng", Name: "English"}}
	const wantTag = "tag must be valid UTF-8 without a NUL character"
	const wantLanguage = "language_code must be valid UTF-8 without a NUL character"

	for _, test := range []struct {
		name string
		rule Rule
		want string
	}{
		{
			name: "NUL tag",
			rule: Rule{
				Priority:   1,
				ActivityID: 1,
				Tag:        "book\x00",
				Source:     SourceAmount,
				Rate:       1,
			},
			want: wantTag,
		},
		{
			name: "invalid UTF-8 tag",
			rule: Rule{
				Priority:   1,
				ActivityID: 1,
				Tag:        "book\xff",
				Source:     SourceAmount,
				Rate:       1,
			},
			want: wantTag,
		},
		{
			name: "NUL language_code",
			rule: Rule{
				Priority:     1,
				ActivityID:   1,
				LanguageCode: "en\x00",
				Source:       SourceAmount,
				Rate:         1,
			},
			want: wantLanguage,
		},
		{
			name: "invalid UTF-8 language_code",
			rule: Rule{
				Priority:     1,
				ActivityID:   1,
				LanguageCode: "en\xff",
				Source:       SourceAmount,
				Rate:         1,
			},
			want: wantLanguage,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := normalizeDraftRules([]Rule{test.rule}, languages)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf(
					"normalizeDraftRules error = %v (%v), want invalid input %q",
					err,
					errx.KindOf(err),
					test.want,
				)
			}
		})
	}
}
