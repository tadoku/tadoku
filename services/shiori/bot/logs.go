package bot

import (
	"context"
	"net/http"
)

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
	ID       string `json:"id"`
	Language struct {
		Code string `json:"code"`
		Name string `json:"name"`
	} `json:"language"`
	Activity struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	} `json:"activity"`
	Amount *float64 `json:"amount"`
	Unit   *struct {
		Key  string `json:"key"`
		Name string `json:"name"`
	} `json:"unit"`
	DurationSeconds int     `json:"duration_seconds"`
	Score           float64 `json:"score"`
	// URL is the log's page on Tadoku.
	URL string `json:"-"`
}

// Options are the languages, activities and units a log can use.
type Options struct {
	Languages []struct {
		Code string `json:"code"`
		Name string `json:"name"`
	} `json:"languages"`
	Activities []struct {
		ID        int    `json:"id"`
		Name      string `json:"name"`
		InputType string `json:"input_type"`
	} `json:"activities"`
	Units []struct {
		Key          string  `json:"key"`
		ActivityID   int     `json:"activity_id"`
		Name         string  `json:"name"`
		LanguageCode *string `json:"language_code"`
	} `json:"units"`
}

// Log adds a log to the linked user's Tadoku account.
func (b *Bot) Log(ctx context.Context, discordID string, entry LogInput) (Log, error) {
	if entry.Tags == nil {
		entry.Tags = []string{}
	}
	var saved Log
	if err := b.do(ctx, discordID, "POST", "/logs", entry, http.StatusCreated, &saved); err != nil {
		return saved, err
	}
	saved.URL = b.web + "/logs/" + saved.ID
	return saved, nil
}

// Options lists what a new log can use, read as the linked user.
func (b *Bot) Options(ctx context.Context, discordID string) (Options, error) {
	var options Options
	return options, b.do(ctx, discordID, "GET", "/logs/options", nil, http.StatusOK, &options)
}
