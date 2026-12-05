package main

import (
	"testing"
)

func TestLoadConfig(t *testing.T) {
	t.Setenv("GATEWAY_ADDRESS", "test-address")
	t.Setenv("GATEWAY_IMAGE_UPDATER_WEBHOOK_URL", "https://updater.example/webhook")
	t.Setenv("GATEWAY_IMAGE_UPDATER_NAMESPACE", "test-namespace")
	t.Setenv("GATEWAY_IMAGE_UPDATER_NAME", "test-updater")
	t.Setenv("GATEWAY_QUEUE_SIZE", "7")
	t.Setenv("GATEWAY_GHCR_WEBHOOK_SECRET", "test-secret")

	cfg, err := loadConfig()

	if err != nil {
		t.Fatalf("loadConfig() error = %v, want nil", err)
	}
	if cfg.Address != "test-address" {
		t.Errorf("cfg.Address = %q, want %q", cfg.Address, "test-address")
	}
	if cfg.ImageUpdaterWebhookURL != "https://updater.example/webhook" {
		t.Errorf(
			"cfg.ImageUpdaterWebhookURL = %q, want %q",
			cfg.ImageUpdaterWebhookURL,
			"https://updater.example/webhook",
		)
	}
	if cfg.ImageUpdaterNamespace != "test-namespace" {
		t.Errorf("cfg.ImageUpdaterNamespace = %q, want %q", cfg.ImageUpdaterNamespace, "test-namespace")
	}
	if cfg.ImageUpdaterName != "test-updater" {
		t.Errorf("cfg.ImageUpdaterName = %q, want %q", cfg.ImageUpdaterName, "test-updater")
	}
	if cfg.QueueSize != 7 {
		t.Errorf("cfg.QueueSize = %v, want %v", cfg.QueueSize, 7)
	}
	if cfg.GHCRWebhookSecret != "test-secret" {
		t.Errorf("cfg.GHCRWebhookSecret = %q, want %q", cfg.GHCRWebhookSecret, "test-secret")
	}
}
