package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/bwmarrin/discordgo"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tadoku/tadoku/services/shiori/bot"
	"github.com/tadoku/tadoku/services/shiori/commands"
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
			commands.Handle(ctx, shiori, s, event.RawData)
		}
	})
	if err := session.Open(); err != nil {
		return fmt.Errorf("connect to Discord: %w", err)
	}
	defer session.Close()
	if err := commands.Register(session, session.State.User.ID); err != nil {
		return fmt.Errorf("register commands: %w", err)
	}
	slog.Info("shiori is running", "user", session.State.User.Username)
	<-ctx.Done()
	return nil
}
