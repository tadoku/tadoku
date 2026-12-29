package commands

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/bwmarrin/discordgo"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

// modal is a modal response. Shiori builds its own components because discordgo v0.29.0 has no Label component, and
// its select and text input always send fields Discord refuses inside a Label.
type modal struct {
	Type discordgo.InteractionResponseType `json:"type"`
	Data struct {
		CustomID   string  `json:"custom_id"`
		Title      string  `json:"title"`
		Components []label `json:"components"`
	} `json:"data"`
}

const labelType discordgo.ComponentType = 18

type label struct {
	Type        discordgo.ComponentType `json:"type"`
	Label       string                  `json:"label"`
	Description string                  `json:"description,omitempty"`
	Component   input                   `json:"component"`
}

// input is a string select, with Options, or a text input, with Style. A submitted select has Values.
type input struct {
	Type      discordgo.ComponentType  `json:"type"`
	CustomID  string                   `json:"custom_id"`
	Style     discordgo.TextInputStyle `json:"style,omitempty"`
	Value     string                   `json:"value,omitempty"`
	MaxLength int                      `json:"max_length,omitempty"`
	Required  bool                     `json:"required"`
	Options   []choice                 `json:"options,omitempty"`
	Values    []string                 `json:"values,omitempty"`
}

type choice struct {
	Label   string `json:"label"`
	Value   string `json:"value"`
	Default bool   `json:"default,omitempty"`
}

// openLog answers a Fix or Log again button with the log dialog, filled with the button's log.
func openLog(ctx context.Context, shiori *bot.Bot, s *discordgo.Session, interaction *discordgo.Interaction,
	discordID string) {
	id, found := strings.CutPrefix(interaction.MessageComponentData().CustomID, "log:")
	value, ok := drafts.Load(id)
	if !found || !ok || value.(pending).discordID != discordID || time.Since(value.(pending).at) > draftLifetime {
		respond(s, interaction, message("This log is gone. Run /log again."))
		return
	}
	openDialog(ctx, shiori, s, interaction, discordID, value.(pending).draft)
}

// openDialog answers with the log dialog as the interaction's first response, so it must have the options within
// Discord's three seconds.
func openDialog(ctx context.Context, shiori *bot.Bot, s *discordgo.Session, interaction *discordgo.Interaction,
	discordID string, draft bot.Draft) {
	optionsCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	options, last, err := shiori.Options(optionsCtx, discordID)
	cancel()
	switch {
	case errors.Is(err, bot.ErrNotLinked):
		respond(s, interaction, message("Link your Tadoku account first with /link."))
	case err != nil:
		slog.Warn("log options failed", "error", err)
		respond(s, interaction, message("Tadoku is slow to answer. Try /log again in a moment."))
	default:
		respond(s, interaction, dialog(options, last, draft))
	}
}

func respond(s *discordgo.Session, interaction *discordgo.Interaction, response any) {
	endpoint := discordgo.EndpointInteractionResponse(interaction.ID, interaction.Token)
	if _, err := s.Request("POST", endpoint, response); err != nil {
		slog.Warn("open log failed", "error", discordError(err))
		_, _ = s.Request("POST", endpoint, message("Shiori couldn't open the log. Run /log again."))
	}
}

// dialog is the log dialog, filled with the draft and, where it has no language, activity or amount, the user's last
// log. The last log's unit is selected only if it fits the selected activity and language. Minutes the dialog has no
// field for, next to an amount, go in its title and custom ID.
func dialog(options bot.Options, last bot.LogInput, draft bot.Draft) modal {
	language, activity := draft.Choice(last)
	languages, code := languageChoices(options, language)
	var activities, units []choice
	var chosen bot.Activity
	for _, a := range options.Activities {
		selected := strconv.Itoa(a.ID) == activity || strings.EqualFold(a.Name, activity)
		if selected {
			chosen = a
		}
		activities = add(activities, a.Name, strconv.Itoa(a.ID), selected)
	}
	amount, unit := amountAndUnit(options, draft)
	if amount == "" && unit == "" && slices.ContainsFunc(options.Units, func(u bot.Unit) bool {
		return u.Key == last.UnitKey && u.Fits(chosen.ID, code)
	}) {
		unit = last.UnitKey
	}

	for _, first := range []bool{true, false} {
		for _, u := range options.Units {
			names := unitActivities(options, u.Key)
			if slices.Contains(names, chosen.Name) == first {
				units = add(units, u.Name+" ("+strings.Join(names, ", ")+")", u.Key, u.Key == unit)
			}
		}
		if first {
			units = add(units, "Minutes", "minutes", unit == "minutes")
		}
	}

	response := modal{Type: discordgo.InteractionResponseModal}
	response.Data.CustomID, response.Data.Title = "log", "Add a log"
	if minutes, err := strconv.Atoi(draft.Minutes); err == nil && (draft.Amount != "" || draft.Unit != "") &&
		minutes >= 1 && minutes <= bot.MaxMinutes {
		response.Data.CustomID += ":" + strconv.Itoa(minutes)
		response.Data.Title += fmt.Sprintf(" · %d min", minutes)
	}
	selectMenu := func(id string, choices []choice) input {
		return input{Type: discordgo.SelectMenuComponent, CustomID: id, Required: true, Options: choices}
	}
	text := func(id string, style discordgo.TextInputStyle, value string, limit int, required bool) input {
		return input{Type: discordgo.TextInputComponent, CustomID: id, Style: style, Value: cut(value, limit),
			MaxLength: limit, Required: required}
	}
	response.Data.Components = []label{
		{
			Label:       "Language",
			Description: "More languages: /log language:",
			Component:   selectMenu("language", languages),
		},
		{Label: "Activity", Component: selectMenu("activity", activities)},
		{Label: "Amount", Component: text("amount", discordgo.TextInputShort, amount, bot.MaxAmountLength, true)},
		{Label: "Unit", Component: selectMenu("unit", units)},
		{Label: "Description", Component: text("description", discordgo.TextInputParagraph, draft.Description, 255,
			false)},
	}
	for i := range response.Data.Components {
		response.Data.Components[i].Type = labelType
	}
	return response
}

// languageChoices lists the selected language, then the most logged, then the rest, up to the 25 a select holds;
// /log language: reaches every language. It also returns the selected language's code.
// ponytail: static popularity list; refresh from the read-only copy if it drifts.
func languageChoices(options bot.Options, language string) ([]choice, string) {
	popular := strings.Fields("jpn cmn fra kor spa swe nos fas cym heb lat isl deu nld ita tha rus eng vie dan tur " +
		"pol por ind afr")
	var choices []choice
	selected := ""
	for i, code := range append([]string{language}, popular...) {
		j := slices.IndexFunc(options.Languages, func(l bot.Language) bool {
			return strings.EqualFold(l.Code, code) || strings.EqualFold(l.Name, code)
		})
		if j < 0 {
			continue
		}
		if i == 0 {
			selected = options.Languages[j].Code
		}
		choices = add(choices, options.Languages[j].Name, options.Languages[j].Code, i == 0)
	}
	for _, l := range options.Languages {
		choices = add(choices, l.Name, l.Code, false)
	}
	return choices, selected
}

// amountAndUnit keeps an unknown unit visible for correction. Minutes alone use the dialog's Minutes choice.
func amountAndUnit(options bot.Options, draft bot.Draft) (string, string) {
	if draft.Unit == "" {
		if draft.Amount == "" && draft.Minutes != "" {
			return draft.Minutes, "minutes"
		}
		return draft.Amount, ""
	}
	for _, u := range options.Units {
		if strings.EqualFold(u.Key, draft.Unit) || strings.EqualFold(u.Name, draft.Unit) {
			return draft.Amount, u.Key
		}
	}
	amount := draft.Amount
	if len(amount)+1+len([]rune(draft.Unit)) > bot.MaxAmountLength {
		if value, err := strconv.ParseFloat(amount, 64); err == nil {
			compact := strconv.FormatFloat(value, 'g', -1, 64)
			if len(compact) < len(amount) {
				amount = compact
			}
		}
	}
	return strings.TrimSpace(amount + " " + draft.Unit), ""
}

// unitActivities names the activities a unit is for.
func unitActivities(options bot.Options, key string) []string {
	var names []string
	for _, u := range options.Units {
		i := slices.IndexFunc(options.Activities, func(a bot.Activity) bool { return a.ID == u.ActivityID })
		if u.Key == key && i >= 0 && !slices.Contains(names, options.Activities[i].Name) {
			names = append(names, options.Activities[i].Name)
		}
	}
	return names
}

// add appends a choice unless the select is full or already has its value.
func add(choices []choice, name, value string, selected bool) []choice {
	if len(choices) == 25 || slices.ContainsFunc(choices, func(c choice) bool { return c.Value == value }) {
		return choices
	}
	return append(choices, choice{Label: cut(name, 100), Value: value, Default: selected})
}

func cut(s string, limit int) string {
	if runes := []rune(s); len(runes) > limit {
		return string(runes[:limit])
	}
	return s
}

// dialogDraft reads a log dialog's submission, whose inputs sit in Labels, and reports whether it was one. The unit
// "minutes" makes the amount minutes; otherwise minutes come from the custom ID.
func dialogDraft(data json.RawMessage) (bot.Draft, bool) {
	var submitted struct {
		CustomID   string  `json:"custom_id"`
		Components []label `json:"components"`
	}
	if err := json.Unmarshal(data, &submitted); err != nil {
		slog.Warn("decode dialog failed", "error", err)
		return bot.Draft{}, false
	}
	prefix, minutes, _ := strings.Cut(submitted.CustomID, ":")
	values := map[string]string{}
	for _, each := range submitted.Components {
		values[each.Component.CustomID] = each.Component.Value
		if len(each.Component.Values) > 0 {
			values[each.Component.CustomID] = each.Component.Values[0]
		}
	}
	draft := bot.Draft{Language: values["language"], Activity: values["activity"], Description: values["description"]}
	if values["unit"] == "minutes" {
		draft.Minutes = values["amount"]
	} else {
		draft.Amount, draft.Unit, draft.Minutes = values["amount"], values["unit"], minutes
	}
	return draft, prefix == "log"
}
