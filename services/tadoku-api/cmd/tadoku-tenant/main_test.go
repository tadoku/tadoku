package main

import (
	"context"
	"testing"
)

func TestProviderURL(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		raw  string
		want string
		ok   bool
	}{
		{raw: "http://:4455"},
		{raw: "http://host?"},
		{raw: "http://host#"},
		{raw: "http://host/", want: "http://host", ok: true},
		{raw: "http://oathkeeper-proxy.tdk-dev-oathkeeper:4455/flipt"},
		{raw: "http://oathkeeper-proxy.tdk-dev-oathkeeper:4455"},
		{raw: "https://gateway.example/flipt/"},
		{raw: "http://gateway.example/token-exchange/flipt-management/tadoku-tenant"},
		{
			raw:  "http://flipt.tdk-dev-flipt.svc.cluster.local:8080",
			want: "http://flipt.tdk-dev-flipt.svc.cluster.local:8080", ok: true,
		},
		{raw: "https://flipt.example/fliptish", want: "https://flipt.example/fliptish", ok: true},
	} {
		got, err := providerURL(tc.raw)
		if tc.ok {
			if err != nil || got != tc.want {
				t.Errorf("providerURL(%q)=%q, %v; want %q, nil", tc.raw, got, err, tc.want)
			}
			continue
		}
		if err == nil {
			t.Errorf("providerURL(%q) accepted", tc.raw)
		}
	}
}

func TestCommandRefusalsBeforeConfiguration(t *testing.T) {
	for _, args := range [][]string{
		{}, {"unknown"}, {"provision", "--tenant", "tadoku/prod", "--flipt-features", "/absent"},
		{"teardown", "--tenant", "tadoku"}, {"teardown", "--tenant", "branch-0123abcd"},
		{"teardown", "--tenant", "tadoku/branch"}, {"teardown", "--tenant", "tadoku/branch-0123abcd", "extra"},
		{"provision", "--tenant", "tadoku/branch-0123abcd"},
		{"provision", "--tenant", "tadoku/branch-0123abcd", "--flipt-features", "/absent",
			"--tester", "11111111-1111-4111-8111-111111111111"},
		{"override", "set", "--tenant", "tadoku/prod", "--component", "tadoku-worker"},
		{"override", "set", "--tenant", "tadoku/branch-0123abcd", "--component", "unregistered-worker"},
		{"override", "clear", "--tenant", "tadoku/branch-0123abcd", "--component", "unregistered-worker"},
	} {
		if _, err := parseCommand(args); err == nil {
			t.Errorf("accepted unsafe command %v", args)
		}
		if err := run(context.Background(), args); err == nil {
			t.Errorf("unsafe command ran: %v", args)
		}
	}
}

func TestCommandParsesProvision(t *testing.T) {
	command, err := parseCommand([]string{
		"provision", "--tenant", "tadoku/branch-0123abcd", "--flipt-features", "features.yaml",
	})
	if err != nil || command.features != "features.yaml" || command.key.String() != "tadoku/branch-0123abcd" {
		t.Fatalf("parsed command=%+v error=%v", command, err)
	}
}
