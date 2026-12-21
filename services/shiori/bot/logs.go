package bot

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
)

// Draft is a log as the user typed it. Language and activity are names or codes in any case, and Amount is a number
// and a unit, such as "30 pages".
type Draft struct {
	Language, Activity, Amount, Minutes, Description string
}

// Problem says why a draft wasn't saved, in words the user can act on.
type Problem string

func (p Problem) Error() string { return string(p) }

// LogInput is a new log: an amount in a unit, a duration in seconds, or both.
type LogInput struct {
	LanguageCode    string   `json:"language_code"`
	ActivityID      int      `json:"activity_id"`
	Amount          float64  `json:"amount,omitempty"`
	UnitKey         string   `json:"unit_key,omitempty"`
	DurationSeconds int      `json:"duration_seconds,omitempty"`
	Tags            []string `json:"tags"`
	Description     string   `json:"description,omitempty"`
}

// Log is a saved log, as the API returns it.
type Log struct {
	ID              string   `json:"id"`
	Language        Language `json:"language"`
	Activity        Activity `json:"activity"`
	Amount          *float64 `json:"amount"`
	Unit            *Unit    `json:"unit"`
	DurationSeconds int      `json:"duration_seconds"`
	Score           float64  `json:"score"`
	// URL is the log's page on Tadoku.
	URL string `json:"-"`
}

// Options are the languages, activities and units a log can use.
type Options struct {
	Languages  []Language `json:"languages"`
	Activities []Activity `json:"activities"`
	Units      []Unit     `json:"units"`
}

type Language struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

type Activity struct {
	ID        int    `json:"id"`
	Name      string `json:"name"`
	InputType string `json:"input_type"`
}

// Unit is a unit of an activity's amount. A unit with a language code fits only that language.
type Unit struct {
	Key          string  `json:"key"`
	ActivityID   int     `json:"activity_id"`
	Name         string  `json:"name"`
	LanguageCode *string `json:"language_code"`
}

// Log adds the draft to the linked user's Tadoku account. A missing language or activity, and the unit of an amount,
// come from the user's last saved log. It also returns the draft in Tadoku's names, as far as it resolved, for the
// user to fix or repeat.
func (b *Bot) Log(ctx context.Context, discordID string, draft Draft) (Log, Draft, error) {
	options, err := b.Options(ctx, discordID)
	if err != nil {
		return Log{}, draft, err
	}
	last, err := b.store.last(ctx, discordID)
	if err != nil {
		return Log{}, draft, err
	}
	entry, draft, err := options.resolve(draft, last)
	if err != nil {
		return Log{}, draft, err
	}
	var saved Log
	err = b.do(ctx, discordID, "POST", "/logs", entry, http.StatusCreated, &saved)
	switch status, _ := errors.AsType[statusError](err); status {
	case http.StatusBadRequest:
		return Log{}, draft, Problem("Tadoku didn't save the log. Check the amount, unit and time.")
	case http.StatusForbidden:
		return Log{}, draft, Problem("Shiori can't add logs to your Tadoku account. Run /link again.")
	}
	if err != nil {
		return Log{}, draft, err
	}
	saved.URL = b.web + "/logs/" + saved.ID
	if err := b.store.remember(ctx, discordID, entry); err != nil {
		slog.Warn("remember the last log failed", "error", err)
	}
	return saved, draft, nil
}

// resolve checks a draft against the options before Tadoku sees it, filling gaps from the last saved log.
func (o Options) resolve(draft Draft, last LogInput) (LogInput, Draft, error) {
	draft = Draft{strings.TrimSpace(draft.Language), strings.TrimSpace(draft.Activity),
		strings.TrimSpace(draft.Amount), strings.TrimSpace(draft.Minutes), strings.TrimSpace(draft.Description)}
	language, activity := draft.Language, draft.Activity
	if language == "" {
		language = last.LanguageCode
	}
	if activity == "" && last.ActivityID != 0 {
		activity = strconv.Itoa(last.ActivityID)
	}
	entry := LogInput{Tags: []string{}, Description: draft.Description}
	switch {
	case language == "" && activity == "":
		return entry, draft, Problem("Add a language and an activity.")
	case language == "":
		return entry, draft, Problem("Add a language.")
	case activity == "":
		return entry, draft, Problem("Add an activity.")
	}

	i := slices.IndexFunc(o.Languages, func(l Language) bool {
		return strings.EqualFold(l.Code, language) || strings.EqualFold(l.Name, language)
	})
	if i < 0 {
		return entry, draft, Problem(fmt.Sprintf("Tadoku has no language %q.", language))
	}
	entry.LanguageCode, draft.Language = o.Languages[i].Code, o.Languages[i].Name

	i = slices.IndexFunc(o.Activities, func(a Activity) bool {
		return strconv.Itoa(a.ID) == activity || strings.EqualFold(a.Name, activity)
	})
	if i < 0 {
		return entry, draft, Problem(fmt.Sprintf("Tadoku has no activity %q.", activity))
	}
	entry.ActivityID, draft.Activity = o.Activities[i].ID, o.Activities[i].Name

	if fields := strings.Fields(draft.Amount); len(fields) > 0 {
		amount, err := strconv.ParseFloat(fields[0], 64)
		if err != nil {
			return entry, draft, Problem("Add an amount for the unit.")
		}
		if !(amount > 0) || math.IsInf(amount, 0) {
			return entry, draft, Problem("The amount must be a number above 0.")
		}
		unit := strings.Join(fields[1:], " ")
		if unit == "" && last.ActivityID == entry.ActivityID {
			unit = last.UnitKey
		}
		if unit == "" {
			return entry, draft, Problem("Add a unit to the amount.")
		}
		i = slices.IndexFunc(o.Units, func(u Unit) bool {
			fits := u.LanguageCode == nil || *u.LanguageCode == entry.LanguageCode
			return u.ActivityID == entry.ActivityID && fits &&
				(strings.EqualFold(u.Key, unit) || strings.EqualFold(u.Name, unit))
		})
		if i < 0 {
			problem := fmt.Sprintf("%q isn't a unit for %s in %s.", unit, draft.Activity, draft.Language)
			return entry, draft, Problem(problem)
		}
		entry.Amount, entry.UnitKey = amount, o.Units[i].Key
		draft.Amount = strconv.FormatFloat(amount, 'g', -1, 64) + " " + o.Units[i].Name
	}

	if draft.Minutes != "" {
		minutes, err := strconv.Atoi(draft.Minutes)
		if err != nil || minutes < 1 {
			return entry, draft, Problem("Minutes must be a whole number above 0.")
		}
		entry.DurationSeconds = minutes * 60
	}
	if entry.UnitKey == "" && entry.DurationSeconds == 0 {
		return entry, draft, Problem("Add an amount with a unit, or minutes.")
	}
	return entry, draft, nil
}

// Options lists what a new log can use, read as the linked user.
func (b *Bot) Options(ctx context.Context, discordID string) (Options, error) {
	var options Options
	return options, b.do(ctx, discordID, "GET", "/logs/options", nil, http.StatusOK, &options)
}
