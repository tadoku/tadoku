package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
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
	session.AddHandler(func(s *discordgo.Session, event *discordgo.InteractionCreate) {
		handle(ctx, shiori, s, event.Interaction)
	})
	if err := session.Open(); err != nil {
		return fmt.Errorf("connect to Discord: %w", err)
	}
	defer session.Close()
	if _, err := session.ApplicationCommandBulkOverwrite(session.State.User.ID, "", commands); err != nil {
		return fmt.Errorf("register commands: %w", err)
	}
	slog.Info("shiori is running", "user", session.State.User.Username)
	<-ctx.Done()
	return nil
}

var (
	minutesOption = &discordgo.ApplicationCommandOption{
		Type:        discordgo.ApplicationCommandOptionInteger,
		Name:        "minutes",
		Description: "Time spent",
		MinValue:    ptr(1.0),
	}
	descriptionOption = &discordgo.ApplicationCommandOption{
		Type:        discordgo.ApplicationCommandOptionString,
		Name:        "description",
		Description: "What you read or listened to",
		MaxLength:   255,
	}
)

func option(
	kind discordgo.ApplicationCommandOptionType,
	name, description string,
	required, autocomplete bool,
) *discordgo.ApplicationCommandOption {
	return &discordgo.ApplicationCommandOption{
		Type:         kind,
		Name:         name,
		Description:  description,
		Required:     required,
		Autocomplete: autocomplete,
	}
}

var commands = []*discordgo.ApplicationCommand{
	{Name: "link", Description: "Connect your Tadoku account"},
	{
		Name:        "log",
		Description: "Add a log to your Tadoku account",
		Options: []*discordgo.ApplicationCommandOption{
			option(discordgo.ApplicationCommandOptionString, "language", "Language", true, true),
			option(discordgo.ApplicationCommandOptionString, "activity", "Activity", true, true),
			option(discordgo.ApplicationCommandOptionNumber, "amount", "Amount, in the unit", false, false),
			option(discordgo.ApplicationCommandOptionString, "unit", "Unit of the amount", false, true),
			minutesOption,
			descriptionOption,
		},
	},
	{Name: "unlink", Description: "Disconnect your Tadoku account from Shiori"},
}

func ptr[T any](value T) *T { return &value }

func handle(ctx context.Context, shiori *bot.Bot, s *discordgo.Session, interaction *discordgo.Interaction) {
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
			edit(s, interaction, addLog(ctx, shiori, interaction, user.ID))
		case "unlink":
			edit(s, interaction, unlink(ctx, shiori, user.ID))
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
		slog.Warn("acknowledge failed", "error", err)
	}
	return err == nil
}

func edit(s *discordgo.Session, interaction *discordgo.Interaction, text string) bool {
	_, err := s.InteractionResponseEdit(interaction, &discordgo.WebhookEdit{Content: &text})
	if err != nil {
		slog.Warn("edit failed", "error", err)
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

func addLog(ctx context.Context, shiori *bot.Bot, interaction *discordgo.Interaction, discordID string) string {
	entry := bot.LogInput{}
	for _, option := range interaction.ApplicationCommandData().Options {
		switch option.Name {
		case "language":
			entry.LanguageCode = option.StringValue()
		case "activity":
			entry.ActivityID, _ = strconv.Atoi(option.StringValue())
		case "amount":
			entry.Amount = option.FloatValue()
		case "unit":
			entry.UnitKey = option.StringValue()
		case "minutes":
			entry.DurationSeconds = int(option.IntValue()) * 60
		case "description":
			entry.Description = option.StringValue()
		}
	}
	saved, err := shiori.Log(ctx, discordID, entry)
	if errors.Is(err, bot.ErrNotLinked) {
		return "Link your Tadoku account first with /link."
	}
	if err != nil {
		slog.Warn("log failed", "error", err)
		return "Tadoku didn't save the log. Check the amount, unit and time, then try again."
	}
	amount := ""
	if saved.Amount != nil && saved.Unit != nil {
		amount = fmt.Sprintf("%g %s, ", *saved.Amount, saved.Unit.Name)
	}
	if saved.DurationSeconds > 0 {
		amount += fmt.Sprintf("%d min, ", saved.DurationSeconds/60)
	}
	return fmt.Sprintf("Logged %s%s in %s. Score: %g", amount, saved.Activity.Name, saved.Language.Name, saved.Score)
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

// suggest offers the languages, activities and units Tadoku allows, read with the user's own access.
func suggest(
	ctx context.Context,
	shiori *bot.Bot,
	s *discordgo.Session,
	interaction *discordgo.Interaction,
	discordID string,
) {
	var choices []*discordgo.ApplicationCommandOptionChoice
	options, err := shiori.Options(ctx, discordID)
	if err == nil {
		chosen := map[string]string{}
		var focused *discordgo.ApplicationCommandInteractionDataOption
		for _, option := range interaction.ApplicationCommandData().Options {
			chosen[option.Name] = fmt.Sprint(option.Value)
			if option.Focused {
				focused = option
			}
		}
		if focused != nil {
			typed := strings.ToLower(chosen[focused.Name])
			add := func(name, value string) {
				if len(choices) < 25 && strings.Contains(strings.ToLower(name), typed) {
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
				for _, unit := range options.Units {
					fits := unit.LanguageCode == nil || *unit.LanguageCode == chosen["language"]
					if strconv.Itoa(unit.ActivityID) == chosen["activity"] && fits {
						add(unit.Name, unit.Key)
					}
				}
			}
		}
	}
	err = s.InteractionRespond(interaction, &discordgo.InteractionResponse{
		Type: discordgo.InteractionApplicationCommandAutocompleteResult,
		Data: &discordgo.InteractionResponseData{Choices: choices},
	})
	if err != nil {
		slog.Warn("autocomplete failed", "error", err)
	}
}
