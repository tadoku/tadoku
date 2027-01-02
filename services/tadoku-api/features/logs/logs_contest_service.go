package logs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestwindow"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type contestLogView struct {
	ContestID uuid.UUID
	Log       Log
}

func (s *Service) FindContestLog(ctx context.Context, contestID, logID uuid.UUID) (*Log, error) {
	views, err := s.logs.ContestLogViews(ctx, logID, &contestID)
	if err != nil {
		return nil, err
	}
	if len(views) == 0 {
		return nil, ErrLogNotFound
	}
	log := views[0].Log
	if err := hydrateLogActivity(&log); err != nil {
		return nil, err
	}
	return &log, nil
}

func (s *Service) FindParticipantEntry(ctx context.Context, contestID, userID, logID uuid.UUID) (*Log, error) {
	log, err := s.FindContestLog(ctx, contestID, logID)
	if err != nil {
		return nil, err
	}
	if log.UserID != userID {
		return nil, ErrLogNotFound
	}
	return log, nil
}

func (s *Service) FindOriginalContestLog(ctx context.Context, contestID, userID, logID uuid.UUID) (*Log, error) {
	log, err := s.FindLog(ctx, logID)
	if err != nil {
		return nil, err
	}
	if log.UserID != userID || !slices.ContainsFunc(log.Registrations, func(ref RegistrationReference) bool {
		return ref.ContestID == contestID
	}) {
		return nil, ErrLogNotFound
	}
	log.Registrations = nil
	return log, nil
}

func contestLogChanges(logID uuid.UUID, before, after []contestLogView) []contestevent.Change {
	previous := make(map[uuid.UUID]Log, len(before))
	for _, view := range before {
		previous[view.ContestID] = view.Log
	}

	changes := make([]contestevent.Change, 0)
	remaining := make(map[uuid.UUID]struct{}, len(after))
	for _, view := range after {
		remaining[view.ContestID] = struct{}{}
		old, exists := previous[view.ContestID]
		kind := contestevent.Submitted
		if exists {
			if sameContestLogFields(old, view.Log) {
				continue
			}
			kind = contestevent.Updated
		}
		changes = append(changes, contestevent.Change{ContestID: view.ContestID, LogID: logID, Type: kind})
	}

	for _, view := range before {
		if _, exists := remaining[view.ContestID]; !exists {
			changes = append(changes, contestevent.Change{
				ContestID: view.ContestID,
				LogID:     logID,
				Type:      contestevent.Withdrawn,
			})
		}
	}
	return changes
}

func sameContestLogFields(a, b Log) bool {
	return sameMeasuredAmount(a.Tracking.Amount, b.Tracking.Amount) &&
		a.Tracking.Score == b.Tracking.Score &&
		a.UnitName == b.UnitName &&
		reflect.DeepEqual(a.Description, b.Description) &&
		reflect.DeepEqual(a.Tracking.DurationSeconds, b.Tracking.DurationSeconds) &&
		slices.Equal(a.Tags, b.Tags)
}

func sameMeasuredAmount(a, b *logscore.Amount) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Value == b.Value
}

type ModerationScoreParameters struct {
	UnitKey         *string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
}

// Bind the reviewed score to the submitted tracking and the contest copy it would replace.
func CorrectionRevision(contestID uuid.UUID, log *Log, p ModerationScoreParameters, score float32) (string, error) {
	data, err := json.Marshal([]any{contestID, log.ID, log.UserID, log.Activity.ID, log.LanguageCode,
		log.Tracking, log.Tags, log.Description, p, score})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}

type LogCorrection struct {
	ModerationScoreParameters
	Description *string
	Revision    string
}

type preparedCorrection struct {
	contestID uuid.UUID
	current   *Log
	edit      LogCorrection
	at        time.Time
}

func (s *Service) PrepareContestCorrection(
	ctx postgres.TxContext,
	contestID uuid.UUID,
	current *Log,
	edit LogCorrection,
	contestEnd, at time.Time,
) (*preparedCorrection, error) {
	if !contestwindow.Unfinished(contestEnd, at) {
		return nil, errx.NewForbiddenError("contest has ended")
	}
	if err := validateDescription(edit.Description); err != nil {
		return nil, err
	}
	if _, err := s.lockMutableLog(ctx, current.ID); err != nil {
		return nil, err
	}
	return &preparedCorrection{contestID: contestID, current: current, edit: edit, at: at}, nil
}

func (c *preparedCorrection) Input() logscore.Input {
	return logscore.Input{
		ActivityID: c.current.Activity.ID, LanguageCode: c.current.LanguageCode,
		UnitKey: c.edit.UnitKey, Amount: c.edit.Amount, DurationSeconds: c.edit.DurationSeconds, Tags: c.edit.Tags,
	}
}

type scoredCorrection struct {
	contestID uuid.UUID
	current   *Log
	corrected Log
	at        time.Time
}

func (correction *preparedCorrection) WithScore(scored logscore.Result) (*scoredCorrection, error) {
	if len(scored.ContestTrackings) != 1 || scored.ContestTrackings[0].ContestID != correction.contestID {
		return nil, errx.NewInvalidInputError("expected one score for the selected contest_id")
	}
	current, edit := correction.current, correction.edit
	target := scored.ContestTrackings[0]
	revision, err := CorrectionRevision(
		target.ContestID, current, edit.ModerationScoreParameters, target.Tracking.Score,
	)
	if err != nil {
		return nil, err
	}
	if edit.Revision != revision {
		return nil, errx.NewConflictError("contest entry preview changed")
	}

	corrected := *current
	corrected.Tracking = target.Tracking
	corrected.Tags = sortedTags(scored.Tags)
	corrected.Description = edit.Description
	return &scoredCorrection{target.ContestID, current, corrected, correction.at}, nil
}

type CorrectionResult struct {
	Events        []contestevent.Change
	ChangedFields []string
}

func changedCorrectionFields(before, after Log) []string {
	changed := make([]string, 0, 5)
	if amountChanged(before.Tracking.Amount, after.Tracking.Amount) {
		changed = append(changed, "amount")
	}
	if unitChanged(before.Tracking.Amount, after.Tracking.Amount) {
		changed = append(changed, "unit")
	}
	if !reflect.DeepEqual(before.Tracking.DurationSeconds, after.Tracking.DurationSeconds) {
		changed = append(changed, "duration")
	}
	if !slices.Equal(before.Tags, after.Tags) {
		changed = append(changed, "tags")
	}
	if !reflect.DeepEqual(before.Description, after.Description) {
		changed = append(changed, "description")
	}
	return changed
}

func amountChanged(a, b *logscore.Amount) bool {
	if a == nil || b == nil {
		return a != b
	}
	return a.Value != b.Value
}

func unitChanged(a, b *logscore.Amount) bool {
	if a == nil || b == nil {
		return a != b
	}
	return a.UnitKey != b.UnitKey
}

func (s *Service) CorrectContestLog(ctx postgres.TxContext, correction *scoredCorrection) (CorrectionResult, error) {
	current, corrected := correction.current, correction.corrected
	changed := changedCorrectionFields(*current, corrected)
	if len(changed) == 0 && current.Tracking.Score == corrected.Tracking.Score {
		return CorrectionResult{}, nil
	}
	if err := s.logs.CorrectContestLog(ctx, correction.contestID, corrected, correction.at); err != nil {
		return CorrectionResult{}, err
	}
	change := contestevent.Change{ContestID: correction.contestID, LogID: current.ID, Type: contestevent.Updated}
	return CorrectionResult{Events: []contestevent.Change{change}, ChangedFields: changed}, nil
}
