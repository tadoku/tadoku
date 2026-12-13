package scoring

import (
	"math"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var (
	ErrRuleSetNotFound      = errx.NewNotFoundError("scoring rule set not found")
	ErrContestNotFound      = errx.NewNotFoundError("contest not found")
	ErrRuleSetAlreadyExists = errx.NewConflictError("scoring rule set already exists")
	ErrRuleSetNotDraft      = errx.NewConflictError("only draft scoring rule sets can be published")
)

type Source string

const (
	SourceAmount          Source = "amount"
	SourceDurationMinutes Source = "duration_minutes"
)

type mode string

const (
	modeReplace  mode = "replace"
	modeOverride mode = "override"
)

type Rule struct {
	ID           uuid.UUID
	Priority     int32
	Stackable    bool
	ActivityID   int32
	UnitKey      string
	LanguageCode string
	Tag          string
	Source       Source
	Rate         float32
}

type RuleSet struct {
	ID        uuid.UUID
	Scope     Scope
	Version   int32
	Status    Status
	Active    bool
	Rules     []Rule
	CreatedAt time.Time
}

type Scope interface {
	isScope()
}

type PlatformScope struct{}

func (PlatformScope) isScope() {}

type ContestScope struct {
	ContestID     uuid.UUID
	Configuration ContestDraftConfiguration
}

func (ContestScope) isScope() {}

type Status interface {
	isStatus()
}

type Draft struct{}

func (Draft) isStatus() {}

type Published struct {
	At time.Time
}

func (Published) isStatus() {}

type ContestDraftParameters struct {
	ContestID     uuid.UUID
	ContestStart  time.Time
	Configuration ContestDraftConfiguration
	Rules         []Rule
}

type ContestDraftConfiguration interface {
	isContestDraftConfiguration()
}

type Replace struct{}

func (Replace) isContestDraftConfiguration() {}

type Override struct {
	FallbackRuleSetID uuid.UUID
}

func (Override) isContestDraftConfiguration() {}

func NewContestDraftConfiguration(rawMode string, fallbackRuleSetID *uuid.UUID) (ContestDraftConfiguration, error) {
	switch mode(rawMode) {
	case modeReplace:
		if fallbackRuleSetID != nil {
			return nil, errx.NewInvalidInputError("replace rule sets cannot have a fallback")
		}

		return Replace{}, nil
	case modeOverride:
		if fallbackRuleSetID == nil {
			return nil, errx.NewInvalidInputError("override rule sets require a fallback")
		}

		return Override{FallbackRuleSetID: *fallbackRuleSetID}, nil
	default:
		return nil, errx.NewInvalidInputError("contest scoring mode is required")
	}
}

func normalizeDraftRules(rules []Rule, languages []domainlanguages.Language) ([]Rule, error) {
	rules = append([]Rule(nil), rules...)
	languageCodes := make(map[string]struct{}, len(languages))
	for _, language := range languages {
		languageCodes[language.Code] = struct{}{}
	}

	priorities := make(map[int32]struct{}, len(rules))
	for i := range rules {
		rule := &rules[i]
		if !storableText(rule.Tag) {
			return nil, errx.NewInvalidInputError(
				"tag must be valid UTF-8 without a NUL character",
			)
		}
		if !storableText(rule.LanguageCode) {
			return nil, errx.NewInvalidInputError(
				"language_code must be valid UTF-8 without a NUL character",
			)
		}
		rule.Tag = strings.ToLower(strings.TrimSpace(rule.Tag))
		rule.LanguageCode = strings.ToLower(strings.TrimSpace(rule.LanguageCode))
		if rule.Priority < 0 {
			return nil, errx.NewInvalidInputError("rule priority must be non-negative")
		}
		if _, duplicate := priorities[rule.Priority]; duplicate {
			return nil, errx.NewInvalidInputError("rule priorities must be unique")
		}
		priorities[rule.Priority] = struct{}{}
		if _, ok := activities.Find(rule.ActivityID); !ok {
			return nil, errx.NewInvalidInputError("rule activity_id is not valid")
		}
		if rule.UnitKey != "" {
			if _, err := activities.ResolveUnit(rule.ActivityID, rule.UnitKey, ""); err != nil {
				return nil, errx.NewInvalidInputError("rule " + err.Error())
			}
		}
		if len(rule.LanguageCode) > 10 {
			return nil, errx.NewInvalidInputError("rule language_code is too long")
		}
		if rule.LanguageCode != "" {
			if _, exists := languageCodes[rule.LanguageCode]; !exists {
				return nil, errx.NewInvalidInputError("rule language_code is not valid")
			}
		}
		if rule.Tag != "" {
			tags, err := normalizeTags([]string{rule.Tag})
			if err != nil {
				return nil, err
			}
			if len(tags) != 1 {
				return nil, errx.NewInvalidInputError("rule tag is invalid")
			}
			rule.Tag = tags[0]
		}
		if rule.Source != SourceAmount && rule.Source != SourceDurationMinutes {
			return nil, errx.NewInvalidInputError("rule score_source is not valid")
		}
		if !finite(rule.Rate) || rule.Rate < 0 {
			return nil, errx.NewInvalidInputError("rule rate must be non-negative and finite")
		}
	}
	return rules, nil
}

type PreviewParameters struct {
	UnitKey         *string
	ActivityID      int32
	LanguageCode    string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
	Contests        []PreviewContest
}

type PreviewContest struct {
	RegistrationID uuid.UUID
	ContestID      uuid.UUID
}

type Estimate struct {
	Score     float32
	Source    Source
	RuleSetID *uuid.UUID
	Rules     []logscore.AppliedRule
}

type ContestEstimate struct {
	RegistrationID uuid.UUID
	ContestID      uuid.UUID
	Estimate       Estimate
}

type Preview struct {
	Platform Estimate
	Contests []ContestEstimate
}

type scoringInput struct {
	activityID      int32
	unitKey         string
	languageCode    string
	tags            []string
	amount          *float32
	durationSeconds *int32
}

func ValidatePreview(parameters PreviewParameters) error {
	if parameters.ActivityID == 0 {
		return errx.NewInvalidInputError("activity_id is required")
	}
	if err := validateLanguageCode(parameters.LanguageCode); err != nil {
		return err
	}

	_, err := normalizeTags(parameters.Tags)
	if err != nil {
		return err
	}

	_, err = resolveUnit(parameters)
	return err
}

func evaluate(input scoringInput, ruleSet RuleSet) (Estimate, bool, error) {
	value, source, err := scoreableValue(input)
	if err != nil {
		return Estimate{}, false, err
	}

	rules := append([]Rule(nil), ruleSet.Rules...)
	sort.SliceStable(rules, func(i, j int) bool { return rules[i].Priority < rules[j].Priority })

	tags := make(map[string]struct{}, len(input.tags))
	for _, tag := range input.tags {
		tags[tag] = struct{}{}
	}

	var base *Rule
	modifiers := make([]Rule, 0)
	priorities := make(map[int32]struct{}, len(rules))
	for i := range rules {
		rule := &rules[i]
		if err := validateStoredRule(*rule, priorities); err != nil {
			return Estimate{}, false, err
		}
		priorities[rule.Priority] = struct{}{}

		if !ruleMatches(*rule, input, source, tags) {
			continue
		}
		if rule.Stackable {
			modifiers = append(modifiers, *rule)
		} else if base == nil {
			base = rule
		}
	}

	estimate := Estimate{
		Score:  0,
		Source: source,
		Rules:  []logscore.AppliedRule{},
	}
	if base == nil {
		return estimate, false, nil
	}
	estimate.Score = value * base.Rate
	estimate.RuleSetID = &ruleSet.ID
	estimate.Rules = append(estimate.Rules, logscore.AppliedRule{
		RuleID: base.ID,
		Rate:   base.Rate,
	})
	for _, rule := range modifiers {
		estimate.Score *= rule.Rate
		estimate.Rules = append(estimate.Rules, logscore.AppliedRule{
			RuleID: rule.ID,
			Rate:   rule.Rate,
		})
	}
	return estimate, true, nil
}

func validateStoredRule(rule Rule, priorities map[int32]struct{}) error {
	if _, duplicate := priorities[rule.Priority]; duplicate {
		return errx.NewInternalError("duplicate rule priority")
	}
	if _, ok := activities.Find(rule.ActivityID); !ok {
		return errx.NewInternalError("invalid rule activity")
	}
	if rule.Source != SourceAmount && rule.Source != SourceDurationMinutes {
		return errx.NewInternalError("invalid rule source")
	}
	if !finite(rule.Rate) || rule.Rate < 0 {
		return errx.NewInternalError("invalid rule rate")
	}
	return nil
}

func ruleMatches(rule Rule, input scoringInput, source Source, tags map[string]struct{}) bool {
	if rule.Source != source || rule.ActivityID != input.activityID {
		return false
	}
	if rule.UnitKey != "" && rule.UnitKey != input.unitKey {
		return false
	}
	if rule.LanguageCode != "" && rule.LanguageCode != input.languageCode {
		return false
	}
	if rule.Tag != "" {
		_, matches := tags[rule.Tag]
		return matches
	}
	return true
}

func scoreableValue(input scoringInput) (float32, Source, error) {
	if _, ok := activities.Find(input.activityID); !ok {
		return 0, "", errx.NewInvalidInputError("activity_id is not valid")
	}
	if input.languageCode == "" {
		return 0, "", errx.NewInvalidInputError("language_code is required")
	}
	if input.amount != nil {
		if !finite(*input.amount) || *input.amount <= 0 {
			return 0, "", errx.NewInvalidInputError("amount must be positive and finite")
		}
		return *input.amount, SourceAmount, nil
	}
	if input.durationSeconds != nil && *input.durationSeconds > 0 {
		return float32(*input.durationSeconds) / 60, SourceDurationMinutes, nil
	}
	return 0, "", errx.NewInvalidInputError("amount or duration_seconds is required")
}

func finite(value float32) bool { return !math.IsNaN(float64(value)) && !math.IsInf(float64(value), 0) }

func normalizeTags(tags []string) ([]string, error) {
	seen := make(map[string]struct{}, len(tags))
	result := make([]string, 0, len(tags))
	for _, tag := range tags {
		if !storableText(tag) {
			return nil, errx.NewInvalidInputError(
				"tag must be valid UTF-8 without a NUL character",
			)
		}
		tag = strings.ToLower(strings.TrimSpace(tag))
		if tag == "" {
			continue
		}
		if utf8.RuneCountInString(tag) > 50 {
			return nil, errx.NewInvalidInputError("tag exceeds maximum length of 50 characters")
		}
		if _, exists := seen[tag]; exists {
			continue
		}
		seen[tag] = struct{}{}
		result = append(result, tag)
	}
	if len(result) > 10 {
		return nil, errx.NewInvalidInputError("more than 10 tags remain after normalization")
	}
	return result, nil
}

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}

// validateLanguageCode applies the same language_code checks for log create and score preview.
func validateLanguageCode(code string) error {
	if code == "" {
		return errx.NewInvalidInputError("language_code is required")
	}
	length := utf8.RuneCountInString(code)
	if length < 1 || length > 10 {
		return errx.NewInvalidInputError("language_code must be 1 to 10 characters")
	}
	if !storableText(code) {
		return errx.NewInvalidInputError(
			"language_code must be valid UTF-8 without a NUL character",
		)
	}
	return nil
}
