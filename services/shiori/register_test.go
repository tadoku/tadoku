package main

import (
	"encoding/json"
	"slices"
	"strconv"
	"testing"
)

// TestRegister checks that Shiori overwrites Discord's commands only when a field it sets differs. An overwrite that
// changes a command makes Discord refuse it from clients that haven't reloaded it, so a restart must not change them.
// Discord answers with the commands in its own order and with fields Shiori never sets.
func TestRegister(t *testing.T) {
	d := fakeDiscord(t)
	registered := func(change func([]map[string]any)) string {
		raw, _ := json.Marshal(commands)
		var list []map[string]any
		if err := json.Unmarshal(raw, &list); err != nil {
			t.Fatal(err)
		}
		for i, command := range list {
			command["id"], command["application_id"], command["version"] = strconv.Itoa(i+1), "app", "1"
			command["type"], command["nsfw"], command["default_member_permissions"] = 1, false, nil
			command["integration_types"], command["contexts"] = []int{0}, []int{0, 1, 2}
		}
		slices.Reverse(list)
		change(list)
		out, _ := json.Marshal(list)
		return string(out)
	}
	logOptions := func(list []map[string]any) []any {
		i := slices.IndexFunc(list, func(command map[string]any) bool { return command["name"] == "log" })
		return list[i]["options"].([]any)
	}
	for _, each := range []struct {
		name, registered string
		overwrite        bool
	}{
		{"unchanged", registered(func([]map[string]any) {}), false},
		{"none registered", "[]", true},
		{"a command removed", registered(func(list []map[string]any) {
			list[0]["name"] = "old"
		}), true},
		{"an option's max length changed", registered(func(list []map[string]any) {
			logOptions(list)[0].(map[string]any)["max_length"] = 50
		}), true},
		{"an option made required", registered(func(list []map[string]any) {
			logOptions(list)[0].(map[string]any)["required"] = true
		}), true},
	} {
		d.mu.Lock()
		d.registered = each.registered
		d.mu.Unlock()
		if err := register(d.session, "app"); err != nil {
			t.Errorf("%s: %v", each.name, err)
		}
		var methods []string
		for _, call := range d.take() {
			if call.Path != "/api/applications/app/commands" {
				t.Errorf("%s: call to %s", each.name, call.Path)
			}
			methods = append(methods, call.Method)
		}
		if overwrote := slices.Contains(methods, "PUT"); overwrote != each.overwrite || methods[0] != "GET" {
			t.Errorf("%s: calls %v, want a read and overwrite %t", each.name, methods, each.overwrite)
		}
	}
}
