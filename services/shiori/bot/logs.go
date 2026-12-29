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
	"time"
)

// Draft is a log as the user typed it. Language, activity and unit are names or codes in any case.
// Minutes are at most MaxMinutes, as Tadoku keeps the duration in seconds in 32 bits.
type Draft struct {
	Language, Activity, Amount, Unit, Minutes, Description string
}

const MaxMinutes = math.MaxInt32 / 60
const MaxAmountLength = 100

// FormatAmount keeps the full amount in decimal unless it would be cut off in the log dialog.
func FormatAmount(amount float64) string {
	decimal := strconv.FormatFloat(amount, 'f', -1, 64)
	if len(decimal) > MaxAmountLength {
		return strconv.FormatFloat(amount, 'g', -1, 64)
	}
	return decimal
}

// Choice returns the draft's language and activity, or the last saved log's where the draft has none.
func (d Draft) Choice(last LogInput) (string, string) {
	language, activity := d.Language, d.Activity
	if language == "" {
		language = last.LanguageCode
	}
	if activity == "" && last.ActivityID != 0 {
		activity = strconv.Itoa(last.ActivityID)
	}
	return language, activity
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

// Fits reports whether the unit can measure the activity in the language.
func (u Unit) Fits(activityID int, languageCode string) bool {
	return u.ActivityID == activityID && (u.LanguageCode == nil || *u.LanguageCode == languageCode)
}

// Log adds the draft to the linked user's Tadoku account. A missing language or activity, and the unit of an amount,
// come from the user's last saved log. It also returns the draft in Tadoku's names, as far as it resolved, for the
// user to fix or repeat. It holds the user's lock throughout, so a /link to another account can't change whose
// defaults it reads, posts with or remembers.
func (b *Bot) Log(ctx context.Context, discordID string, draft Draft) (Log, Draft, error) {
	unlock, err := b.lock(ctx, discordID)
	if err != nil {
		return Log{}, draft, err
	}
	defer unlock()
	last, err := b.store.last(ctx, discordID)
	if err != nil {
		return Log{}, draft, err
	}
	options, err := b.optionsLocked(ctx, discordID)
	if err != nil {
		return Log{}, draft, err
	}
	entry, draft, err := options.resolve(draft, last)
	if err != nil {
		return Log{}, draft, err
	}
	var saved Log
	err = b.doLocked(ctx, discordID, "POST", "/logs", entry, http.StatusCreated, &saved)
	switch status, _ := errors.AsType[statusError](err); status.code {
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
		strings.TrimSpace(draft.Amount), strings.TrimSpace(draft.Unit), strings.TrimSpace(draft.Minutes),
		strings.TrimSpace(draft.Description)}
	language, activity := draft.Choice(last)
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

	if draft.Amount == "" && draft.Unit != "" {
		return entry, draft, Problem("Add an amount for the unit.")
	}
	if draft.Amount != "" {
		amount, err := strconv.ParseFloat(draft.Amount, 64)
		if err != nil {
			return entry, draft, Problem("Enter the amount as a number like 1200 or 1.5.")
		}
		if !(amount > 0) || math.IsInf(amount, 0) {
			return entry, draft, Problem("The amount must be a number above 0.")
		}
		unit := draft.Unit
		fits := func(u Unit) bool { return u.Fits(entry.ActivityID, entry.LanguageCode) }
		if unit == "" && slices.ContainsFunc(o.Units, func(u Unit) bool { return fits(u) && u.Key == last.UnitKey }) {
			unit = last.UnitKey
		}
		if unit == "" {
			return entry, draft, Problem("Add a unit to the amount.")
		}
		i = slices.IndexFunc(o.Units, func(u Unit) bool {
			return fits(u) && (strings.EqualFold(u.Key, unit) || strings.EqualFold(u.Name, unit))
		})
		if i < 0 {
			problem := fmt.Sprintf("%q isn't a unit for %s in %s.", unit, draft.Activity, draft.Language)
			return entry, draft, Problem(problem)
		}
		entry.Amount, entry.UnitKey = amount, o.Units[i].Key
		draft.Amount = FormatAmount(amount)
		draft.Unit = entry.UnitKey
	}

	if draft.Minutes != "" {
		minutes, err := strconv.Atoi(draft.Minutes)
		if err != nil || minutes < 1 || minutes > MaxMinutes {
			return entry, draft, Problem(fmt.Sprintf("Minutes must be a whole number from 1 to %d.", MaxMinutes))
		}
		entry.DurationSeconds = minutes * 60
	}
	if entry.UnitKey == "" && entry.DurationSeconds == 0 {
		return entry, draft, Problem("Add an amount with a unit, or minutes.")
	}
	return entry, draft, nil
}

// Options lists what a new log can use, and returns the user's last saved log for its defaults. On a cache miss a
// goroutine of its own reads the options as the user, holding the user's lock until any token refresh is saved, so
// Options can give up when ctx ends while the read finishes and fills the cache. Each user has one read at a time.
func (b *Bot) Options(ctx context.Context, discordID string) (Options, LogInput, error) {
	last, err := b.store.last(ctx, discordID)
	if err != nil {
		return Options{}, last, err
	}
	if options, ok := b.cachedOptions(); ok {
		return options, last, nil
	}
	read := &optionsRead{done: make(chan struct{})}
	if running, found := b.reads.LoadOrStore(discordID, read); found {
		read = running.(*optionsRead)
	} else {
		go b.readOptions(discordID, read)
	}
	select {
	case <-read.done:
		return read.options, last, read.err
	case <-ctx.Done():
		return Options{}, last, ctx.Err()
	}
}

// optionsRead is a running read of the options, done once it has its result.
type optionsRead struct {
	done    chan struct{}
	options Options
	err     error
}

// readOptions reads the options as the user, for up to 10 seconds whoever waits on it.
func (b *Bot) readOptions(discordID string, read *optionsRead) {
	defer close(read.done)
	defer b.reads.Delete(discordID)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	unlock, err := b.lock(ctx, discordID)
	if err != nil {
		read.err = err
		return
	}
	defer unlock()
	read.options, read.err = b.optionsLocked(ctx, discordID)
}

// cachedOptions returns the options Tadoku listed in the last 10 minutes. They are the same for every user.
func (b *Bot) cachedOptions() (Options, bool) {
	b.cached.Lock()
	defer b.cached.Unlock()
	return b.cached.options, time.Since(b.cached.at) < 10*time.Minute
}

// optionsLocked returns the cached options, or reads them as the linked user, whose lock the caller holds.
func (b *Bot) optionsLocked(ctx context.Context, discordID string) (Options, error) {
	if cached, ok := b.cachedOptions(); ok {
		return cached, nil
	}
	var options Options
	if err := b.doLocked(ctx, discordID, "GET", "/logs/options", nil, http.StatusOK, &options); err != nil {
		return Options{}, err
	}
	b.cached.Lock()
	b.cached.options, b.cached.at = options, time.Now()
	b.cached.Unlock()
	return options, nil
}
