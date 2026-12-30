package logs

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestwindow"
)

// RemoveUser requires the caller's transaction and a user locked for deletion. It deletes the user's logs except
// their frozen history in finished contests. Only v2 includes corrected descriptions in the scrub and event diff.
func (s *Service) RemoveUser(
	ctx context.Context,
	userID uuid.UUID,
	now time.Time,
	clearCorrections bool,
) (RemovalResult, error) {
	before, err := s.logs.UserContestLogViews(ctx, userID)
	if err != nil {
		return RemovalResult{}, err
	}

	earliestUnfinishedContestEnd := contestwindow.EarliestUnfinishedContestEnd(now)
	if err := s.logs.DeleteUserContestLogsOutsideFinishedContests(ctx, userID, earliestUnfinishedContestEnd); err != nil {
		return RemovalResult{}, err
	}
	kept, err := s.logs.FreezeUserContestHistory(ctx, userID, now)
	if err != nil {
		return RemovalResult{}, err
	}
	if err := s.logs.ClearUserContestLogContent(ctx, userID, clearCorrections); err != nil {
		return RemovalResult{}, err
	}
	if err := s.logs.DeleteUserTags(ctx, userID); err != nil {
		return RemovalResult{}, err
	}
	deleted, err := s.logs.DeleteUserLogsOutsideContests(ctx, userID)
	if err != nil {
		return RemovalResult{}, err
	}
	after, err := s.logs.UserContestLogViews(ctx, userID)
	if err != nil {
		return RemovalResult{}, err
	}

	events := userContestLogChanges(before, after, clearCorrections)
	return RemovalResult{Events: events, DeletedLogs: deleted, KeptLogs: kept}, nil
}

type removalView struct {
	view                 contestLogView
	corrected            bool
	correctedDescription *string
}

func (v removalView) visible(includeCorrections bool) contestLogView {
	if includeCorrections && v.corrected {
		v.view.Log.Description = v.correctedDescription
	}
	return v.view
}

func userContestLogChanges(before, after []removalView, includeCorrections bool) []contestevent.Change {
	remaining := make(map[uuid.UUID][]contestLogView)
	for _, entry := range after {
		view := entry.visible(includeCorrections)
		remaining[view.Log.ID] = append(remaining[view.Log.ID], view)
	}

	var changes []contestevent.Change
	var previous []contestLogView
	for start := 0; start < len(before); {
		logID := before[start].view.Log.ID
		previous = previous[:0]
		for start < len(before) && before[start].view.Log.ID == logID {
			previous = append(previous, before[start].visible(includeCorrections))
			start++
		}
		changes = append(changes, contestLogChanges(logID, previous, remaining[logID])...)
	}
	return changes
}
