package main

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

// input is a string select, with Options, or a text input, with Style.
type input struct {
	Type      discordgo.ComponentType  `json:"type"`
	CustomID  string                   `json:"custom_id"`
	Style     discordgo.TextInputStyle `json:"style,omitempty"`
	Value     string                   `json:"value,omitempty"`
	MaxLength int                      `json:"max_length,omitempty"`
	Required  bool                     `json:"required"`
	Options   []choice                 `json:"options,omitempty"`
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
// log. Minutes the dialog has no field for, next to an amount, go in its title and custom ID. A select holds 25
// choices, so the languages are the selected one and then the most logged; /log language: reaches every language.
// ponytail: static popularity list; refresh from the read-only copy if it drifts.
func dialog(options bot.Options, last bot.LogInput, draft bot.Draft) modal {
	popular := strings.Fields("jpn cmn fra kor spa swe nos fas cym heb lat isl deu nld ita tha rus eng vie dan tur " +
		"pol por ind afr")
	language, activity := draft.Language, draft.Activity
	if language == "" {
		language = last.LanguageCode
	}
	if activity == "" && last.ActivityID != 0 {
		activity = strconv.Itoa(last.ActivityID)
	}
	amount, unit := amountAndUnit(options, last, draft)

	var languages, activities, units []choice
	for i, code := range append([]string{language}, popular...) {
		j := slices.IndexFunc(options.Languages, func(l bot.Language) bool {
			return strings.EqualFold(l.Code, code) || strings.EqualFold(l.Name, code)
		})
		if j >= 0 {
			languages = add(languages, options.Languages[j].Name, options.Languages[j].Code, i == 0)
		}
	}
	chosen := ""
	for _, a := range options.Activities {
		selected := strconv.Itoa(a.ID) == activity || strings.EqualFold(a.Name, activity)
		if selected {
			chosen = a.Name
		}
		activities = add(activities, a.Name, strconv.Itoa(a.ID), selected)
	}
	for _, first := range []bool{true, false} {
		for _, u := range options.Units {
			names := unitActivities(options, u.Key)
			if slices.Contains(names, chosen) == first {
				units = add(units, u.Name+" ("+strings.Join(names, ", ")+")", u.Key, u.Key == unit)
			}
		}
		if first {
			units = add(units, "Minutes", "minutes", unit == "minutes")
		}
	}

	response := modal{Type: discordgo.InteractionResponseModal}
	response.Data.CustomID, response.Data.Title = "log", "Add a log"
	if minutes, err := strconv.Atoi(draft.Minutes); err == nil && draft.Amount != "" && minutes >= 1 &&
		minutes <= bot.MaxMinutes {
		response.Data.CustomID += ":" + draft.Minutes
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
		{Label: "Amount", Component: text("amount", discordgo.TextInputShort, amount, 100, true)},
		{Label: "Unit", Component: selectMenu("unit", units)},
		{Label: "Description", Component: text("description", discordgo.TextInputParagraph, draft.Description, 255,
			false)},
	}
	for i := range response.Data.Components {
		response.Data.Components[i].Type = labelType
	}
	return response
}

// amountAndUnit splits the draft's amount into the dialog's amount and unit. An amount in a unit Tadoku doesn't have
// stays whole, for the user to fix; minutes alone become an amount in minutes; and without either, the unit is the
// last log's.
func amountAndUnit(options bot.Options, last bot.LogInput, draft bot.Draft) (string, string) {
	if draft.Amount == "" && draft.Minutes != "" {
		return draft.Minutes, "minutes"
	}
	if draft.Amount == "" {
		return "", last.UnitKey
	}
	fields := strings.Fields(draft.Amount)
	typed := strings.Join(fields[1:], " ")
	if typed == "" {
		return draft.Amount, ""
	}
	for _, u := range options.Units {
		if strings.EqualFold(u.Key, typed) || strings.EqualFold(u.Name, typed) {
			return fields[0], u.Key
		}
	}
	return draft.Amount, ""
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
		CustomID   string `json:"custom_id"`
		Components []struct {
			Component struct {
				CustomID string   `json:"custom_id"`
				Value    string   `json:"value"`
				Values   []string `json:"values"`
			} `json:"component"`
		} `json:"components"`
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
		draft.Amount, draft.Minutes = strings.TrimSpace(values["amount"]+" "+values["unit"]), minutes
	}
	return draft, prefix == "log"
}
