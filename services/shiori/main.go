package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/bwmarrin/discordgo"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

func main() {
	if err := run(); err != nil {
		slog.Error("shiori stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	key, err := base64.StdEncoding.DecodeString(os.Getenv("SHIORI_TOKEN_KEY"))
	if err != nil {
		return fmt.Errorf("SHIORI_TOKEN_KEY: %w", err)
	}
	pool, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer pool.Close()
	store, err := bot.OpenStore(ctx, pool, key)
	if err != nil {
		return err
	}
	shiori, err := bot.New(ctx, bot.Config{
		Issuer:       os.Getenv("TADOKU_ISSUER"),
		API:          os.Getenv("TADOKU_API"),
		ClientID:     os.Getenv("TADOKU_CLIENT_ID"),
		ClientSecret: os.Getenv("TADOKU_CLIENT_SECRET"),
	}, store)
	if err != nil {
		return err
	}

	session, err := discordgo.New("Bot " + os.Getenv("DISCORD_BOT_TOKEN"))
	if err != nil {
		return err
	}
	session.AddHandler(func(s *discordgo.Session, event *discordgo.Event) {
		if event.Type == "INTERACTION_CREATE" {
			handle(ctx, shiori, s, event.RawData)
		}
	})
	if err := session.Open(); err != nil {
		return fmt.Errorf("connect to Discord: %w", err)
	}
	defer session.Close()
	if err := register(session, session.State.User.ID); err != nil {
		return fmt.Errorf("register commands: %w", err)
	}
	slog.Info("shiori is running", "user", session.State.User.Username)
	<-ctx.Done()
	return nil
}

// register makes Discord's commands match commands. It overwrites them only when a field Shiori sets differs: an
// overwrite that changes a command makes Discord refuse it from clients that haven't reloaded it yet.
func register(s *discordgo.Session, appID string) error {
	have, err := s.ApplicationCommands(appID, "")
	if err != nil {
		return err
	}
	if definition(have) == definition(commands) {
		return nil
	}
	slog.Info("registering commands")
	_, err = s.ApplicationCommandBulkOverwrite(appID, "", commands)
	return err
}

// definition is the JSON of the fields Shiori sets on its commands, in name order. A command without a type is a
// chat input command, as Discord returns it.
func definition(commands []*discordgo.ApplicationCommand) string {
	type option struct {
		Type                   discordgo.ApplicationCommandOptionType
		Name, Description      string
		Required, Autocomplete bool
		MinValue               *float64
		MaxValue               float64
		MaxLength              int
	}
	type command struct {
		Type              discordgo.ApplicationCommandType
		Name, Description string
		Options           []option
	}
	var list []command
	for _, c := range commands {
		each := command{Type: max(c.Type, discordgo.ChatApplicationCommand), Name: c.Name, Description: c.Description}
		for _, o := range c.Options {
			each.Options = append(each.Options,
				option{o.Type, o.Name, o.Description, o.Required, o.Autocomplete, o.MinValue, o.MaxValue, o.MaxLength})
		}
		list = append(list, each)
	}
	slices.SortFunc(list, func(a, b command) int { return strings.Compare(a.Name, b.Name) })
	out, _ := json.Marshal(list)
	return string(out)
}

var commands = []*discordgo.ApplicationCommand{
	{Name: "link", Description: "Connect your Tadoku account"},
	{
		Name:        "log",
		Description: "Add a log to your Tadoku account",
		Options: []*discordgo.ApplicationCommandOption{
			{
				Type:         discordgo.ApplicationCommandOptionString,
				Name:         "language",
				Description:  "Language",
				MaxLength:    100,
				Autocomplete: true,
			},
			{
				Type:         discordgo.ApplicationCommandOptionString,
				Name:         "activity",
				Description:  "Activity",
				MaxLength:    100,
				Autocomplete: true,
			},
			{
				Type:        discordgo.ApplicationCommandOptionNumber,
				Name:        "amount",
				Description: "Amount, in the unit",
			},
			{
				Type:         discordgo.ApplicationCommandOptionString,
				Name:         "unit",
				Description:  "Unit of the amount",
				MaxLength:    60,
				Autocomplete: true,
			},
			{
				Type:        discordgo.ApplicationCommandOptionInteger,
				Name:        "minutes",
				Description: "Time spent",
				MinValue:    new(1.0),
				MaxValue:    bot.MaxMinutes,
			},
			{
				Type:        discordgo.ApplicationCommandOptionString,
				Name:        "description",
				Description: "What you read or listened to",
				MaxLength:   255,
			},
		},
	},
	{Name: "unlink", Description: "Disconnect your Tadoku account from Shiori"},
}

// handle answers an interaction from its gateway JSON.
func handle(ctx context.Context, shiori *bot.Bot, s *discordgo.Session, raw []byte) {
	interaction := &discordgo.Interaction{}
	if err := json.Unmarshal(raw, interaction); err != nil {
		slog.Warn("decode interaction failed", "error", err)
		return
	}
	user := interaction.User
	if interaction.Member != nil {
		user = interaction.Member.User
	}
	if user == nil {
		return
	}
	switch interaction.Type {
	case discordgo.InteractionApplicationCommandAutocomplete:
		suggest(ctx, shiori, s, interaction, user.ID)
	case discordgo.InteractionApplicationCommand:
		if !deferReply(s, interaction) {
			return
		}
		switch interaction.ApplicationCommandData().Name {
		case "link":
			link(ctx, shiori, s, interaction, user.ID)
		case "log":
			addLog(ctx, shiori, s, interaction, user.ID, commandDraft(interaction))
		case "unlink":
			edit(s, interaction, unlink(ctx, shiori, user.ID))
		}
	case discordgo.InteractionMessageComponent:
		openLog(s, interaction, user.ID)
	case discordgo.InteractionModalSubmit:
		if interaction.ModalSubmitData().CustomID == "log" && deferReply(s, interaction) {
			addLog(ctx, shiori, s, interaction, user.ID, modalDraft(interaction))
		}
	}
}

// deferReply acknowledges a command privately within Discord's 3 seconds, before any Tadoku call, so a slow call
// cannot lose the answer after its effect happened. Links, codes and logs are only for the person who asked.
func deferReply(s *discordgo.Session, interaction *discordgo.Interaction) bool {
	err := s.InteractionRespond(interaction, &discordgo.InteractionResponse{
		Type: discordgo.InteractionResponseDeferredChannelMessageWithSource,
		Data: &discordgo.InteractionResponseData{Flags: discordgo.MessageFlagsEphemeral},
	})
	if err != nil {
		slog.Warn("acknowledge failed", "error", discordError(err))
	}
	return err == nil
}

func edit(
	s *discordgo.Session,
	interaction *discordgo.Interaction,
	text string,
	components ...discordgo.MessageComponent,
) bool {
	reply := &discordgo.WebhookEdit{Content: &text}
	if components != nil {
		reply.Components = &components
	}
	_, err := s.InteractionResponseEdit(interaction, reply)
	if err != nil {
		slog.Warn("edit failed", "error", discordError(err))
	}
	return err == nil
}

var polls sync.Map

// poll is a user's running /link poll, kept in polls so a new /link ends the old one: a user never polls twice
// against the app's shared token-endpoint budget.
type poll struct{ cancel context.CancelFunc }

func link(
	ctx context.Context,
	shiori *bot.Bot,
	s *discordgo.Session,
	interaction *discordgo.Interaction,
	discordID string,
) {
	started, err := shiori.StartLink(ctx, discordID)
	if err != nil {
		slog.Warn("start link failed", "error", err)
		edit(s, interaction, "Tadoku didn't answer. Try /link again in a moment.")
		return
	}
	if !edit(s, interaction, fmt.Sprintf("Open %s and enter this code: **%s**\nThe code works for %d minutes.",
		started.VerificationURI, started.UserCode, int(time.Until(started.Expiry).Round(time.Minute).Minutes()))) {
		return
	}
	pollCtx, cancel := context.WithCancel(ctx)
	current := &poll{cancel}
	if previous, ok := polls.Swap(discordID, current); ok {
		previous.(*poll).cancel()
	}
	go func() {
		defer polls.CompareAndDelete(discordID, current)
		defer cancel()
		linked, err := shiori.FinishLink(pollCtx, discordID, started)
		switch {
		case err == nil:
			edit(s, interaction, fmt.Sprintf("Linked to %s on Tadoku.", linked.DisplayName))
		case errors.Is(err, context.Canceled) && ctx.Err() == nil:
			edit(s, interaction, "This code was replaced by a newer /link.")
		case strings.Contains(err.Error(), "access_denied"):
			edit(s, interaction, "You denied access, so nothing was linked.")
		case strings.Contains(err.Error(), "expired_token"), errors.Is(err, context.DeadlineExceeded):
			edit(s, interaction, "The code expired. Run /link to get a new one.")
		default:
			slog.Warn("finish link failed", "error", err)
			edit(s, interaction, "Linking didn't finish. Run /link to try again.")
		}
	}()
}

// addLog answers with a link to the new log and a button to log it again, or with what went wrong and a button to fix
// it. The angle brackets keep Discord from unfurling the log's page into an embed.
func addLog(
	ctx context.Context,
	shiori *bot.Bot,
	s *discordgo.Session,
	interaction *discordgo.Interaction,
	discordID string,
	draft bot.Draft,
) {
	saved, draft, err := shiori.Log(ctx, discordID, draft)
	var problem bot.Problem
	switch {
	case errors.Is(err, bot.ErrNotLinked):
		edit(s, interaction, "Link your Tadoku account first with /link.")
		return
	case errors.As(err, &problem):
		edit(s, interaction, string(problem), button("Fix", discordID, draft))
		return
	case err != nil:
		slog.Warn("log failed", "error", err)
		edit(s, interaction, "Tadoku didn't save the log. Try again in a moment.", button("Fix", discordID, draft))
		return
	}
	amount := ""
	if saved.Amount != nil && saved.Unit != nil {
		amount = fmt.Sprintf("%g %s, ", *saved.Amount, saved.Unit.Name)
	}
	if saved.DurationSeconds > 0 {
		amount += fmt.Sprintf("%d min, ", saved.DurationSeconds/60)
	}
	edit(s, interaction, fmt.Sprintf("[Logged %s%s in %s](<%s>). Score: %g",
		amount, saved.Activity.Name, saved.Language.Name, saved.URL, saved.Score),
		button("Log again", discordID, draft))
}

func commandDraft(interaction *discordgo.Interaction) bot.Draft {
	var draft bot.Draft
	unit := ""
	for _, option := range interaction.ApplicationCommandData().Options {
		switch option.Name {
		case "language":
			draft.Language = option.StringValue()
		case "activity":
			draft.Activity = option.StringValue()
		case "amount":
			draft.Amount = strconv.FormatFloat(option.FloatValue(), 'g', -1, 64)
		case "unit":
			unit = option.StringValue()
		case "minutes":
			draft.Minutes = strconv.FormatInt(option.IntValue(), 10)
		case "description":
			draft.Description = option.StringValue()
		}
	}
	draft.Amount = strings.TrimSpace(draft.Amount + " " + unit)
	return draft
}

var drafts sync.Map

const draftLifetime = 24 * time.Hour

// pending is the log behind a Fix or Log again button, kept in drafts by the ID in the button's custom ID.
// ponytail: drafts live in memory, so a restart forgets them and their buttons ask for /log again; keep them in
// Postgres if that bites.
type pending struct {
	discordID string
	draft     bot.Draft
	at        time.Time
}

func button(label, discordID string, draft bot.Draft) discordgo.MessageComponent {
	drafts.Range(func(id, value any) bool {
		if time.Since(value.(pending).at) > draftLifetime {
			drafts.Delete(id)
		}
		return true
	})
	id := rand.Text()
	drafts.Store(id, pending{discordID, draft, time.Now()})
	return discordgo.ActionsRow{Components: []discordgo.MessageComponent{
		discordgo.Button{Label: label, Style: discordgo.PrimaryButton, CustomID: "log:" + id},
	}}
}

// openLog answers a Fix or Log again button with the log modal, filled with the button's log.
func openLog(s *discordgo.Session, interaction *discordgo.Interaction, discordID string) {
	id, found := strings.CutPrefix(interaction.MessageComponentData().CustomID, "log:")
	value, ok := drafts.Load(id)
	response := message("This log is gone. Run /log again.")
	if found && ok && value.(pending).discordID == discordID && time.Since(value.(pending).at) <= draftLifetime {
		response = logModal(value.(pending).draft)
	}
	if err := s.InteractionRespond(interaction, response); err != nil {
		slog.Warn("open log failed", "error", discordError(err))
		_ = s.InteractionRespond(interaction, message("Shiori couldn't open the log. Run /log again."))
	}
}

func message(text string) *discordgo.InteractionResponse {
	return &discordgo.InteractionResponse{
		Type: discordgo.InteractionResponseChannelMessageWithSource,
		Data: &discordgo.InteractionResponseData{Content: text, Flags: discordgo.MessageFlagsEphemeral},
	}
}

// logModal has one text input for each field of a draft, the five Discord allows. Discord refuses a modal whose value
// is longer than its input allows, so a value is cut to fit; the /log options are short enough that a typed one fits.
func logModal(draft bot.Draft) *discordgo.InteractionResponse {
	var rows []discordgo.MessageComponent
	short := discordgo.TextInputShort
	for _, input := range []discordgo.TextInput{
		{CustomID: "language", Label: "Language", Style: short, Value: draft.Language, MaxLength: 100},
		{CustomID: "activity", Label: "Activity", Style: short, Value: draft.Activity, MaxLength: 100},
		{CustomID: "amount", Label: "Amount and unit", Style: short, Value: draft.Amount, MaxLength: 100},
		{CustomID: "minutes", Label: "Minutes", Style: short, Value: draft.Minutes, MaxLength: 10},
		{
			CustomID:  "description",
			Label:     "Description",
			Style:     discordgo.TextInputParagraph,
			Value:     draft.Description,
			MaxLength: 255,
		},
	} {
		if value := []rune(input.Value); len(value) > input.MaxLength {
			input.Value = string(value[:input.MaxLength])
		}
		rows = append(rows, discordgo.ActionsRow{Components: []discordgo.MessageComponent{input}})
	}
	return &discordgo.InteractionResponse{
		Type: discordgo.InteractionResponseModal,
		Data: &discordgo.InteractionResponseData{CustomID: "log", Title: "Add a log", Components: rows},
	}
}

func modalDraft(interaction *discordgo.Interaction) bot.Draft {
	values := map[string]string{}
	for _, row := range interaction.ModalSubmitData().Components {
		if row, ok := row.(*discordgo.ActionsRow); ok {
			for _, component := range row.Components {
				if input, ok := component.(*discordgo.TextInput); ok {
					values[input.CustomID] = input.Value
				}
			}
		}
	}
	return bot.Draft{Language: values["language"], Activity: values["activity"], Amount: values["amount"],
		Minutes: values["minutes"], Description: values["description"]}
}

func unlink(ctx context.Context, shiori *bot.Bot, discordID string) string {
	unlinked, err := shiori.Unlink(ctx, discordID)
	switch {
	case err != nil:
		slog.Warn("unlink failed", "error", err)
		return "Tadoku didn't answer, so you're still linked. Try /unlink again in a moment."
	case !unlinked:
		return "Your Tadoku account isn't linked."
	default:
		return "Unlinked. Shiori can no longer use your Tadoku account."
	}
}

// suggest offers the languages, activities and units Tadoku allows, read with the user's own access. It answers within
// Discord's three seconds even when Tadoku, the database or the user's lock is slow, and sends the choices field even
// when empty, which discordgo's InteractionResponseData omits.
func suggest(
	ctx context.Context,
	shiori *bot.Bot,
	s *discordgo.Session,
	interaction *discordgo.Interaction,
	discordID string,
) {
	choices := []*discordgo.ApplicationCommandOptionChoice{}
	optionsCtx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
	options, err := shiori.Options(optionsCtx, discordID)
	cancel()
	switch {
	case errors.Is(err, bot.ErrNotLinked):
		choices = append(choices, &discordgo.ApplicationCommandOptionChoice{
			Name:  "Link your Tadoku account first with /link",
			Value: "link",
		})
	case err != nil:
		slog.Warn("autocomplete options failed", "error", err)
	default:
		choices = matches(options, interaction.ApplicationCommandData().Options)
	}
	var answer struct {
		Type discordgo.InteractionResponseType `json:"type"`
		Data struct {
			Choices []*discordgo.ApplicationCommandOptionChoice `json:"choices"`
		} `json:"data"`
	}
	answer.Type = discordgo.InteractionApplicationCommandAutocompleteResult
	answer.Data.Choices = choices
	endpoint := discordgo.EndpointInteractionResponse(interaction.ID, interaction.Token)
	if _, err := s.Request("POST", endpoint, answer); err != nil {
		slog.Warn("autocomplete failed", "error", discordError(err))
	}
}

// matches returns up to 25 choices for the focused option whose names contain what the user typed. Units fit the
// chosen activity and language, when the user chose them.
func matches(
	options bot.Options,
	typed []*discordgo.ApplicationCommandInteractionDataOption,
) []*discordgo.ApplicationCommandOptionChoice {
	choices := []*discordgo.ApplicationCommandOptionChoice{}
	chosen := map[string]string{}
	var focused *discordgo.ApplicationCommandInteractionDataOption
	for _, option := range typed {
		chosen[option.Name] = fmt.Sprint(option.Value)
		if option.Focused {
			focused = option
		}
	}
	if focused == nil {
		return choices
	}
	text := strings.ToLower(chosen[focused.Name])
	add := func(name, value string) {
		if len(choices) < 25 && strings.Contains(strings.ToLower(name), text) {
			choices = append(choices, &discordgo.ApplicationCommandOptionChoice{Name: name, Value: value})
		}
	}
	switch focused.Name {
	case "language":
		for _, language := range options.Languages {
			add(language.Name, language.Code)
		}
	case "activity":
		for _, activity := range options.Activities {
			add(activity.Name, strconv.Itoa(activity.ID))
		}
	case "unit":
		seen := map[string]bool{}
		language, activity := chosen["language"], chosen["activity"]
		for _, unit := range options.Units {
			fits := (activity == "" || strconv.Itoa(unit.ActivityID) == activity) &&
				(language == "" || unit.LanguageCode == nil || *unit.LanguageCode == language)
			if fits && !seen[unit.Key] {
				seen[unit.Key] = true
				add(unit.Name, unit.Key)
			}
		}
	}
	return choices
}

// discordError drops the URL from a failed Discord call: its path holds the interaction's token.
func discordError(err error) error {
	if failed, ok := errors.AsType[*url.Error](err); ok {
		return fmt.Errorf("%s: %w", failed.Op, failed.Err)
	}
	return err
}
