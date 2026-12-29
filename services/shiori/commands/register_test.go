package commands_test

import (
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"testing"

	"github.com/bwmarrin/discordgo"

	"github.com/tadoku/tadoku/services/shiori/commands"
)

// TestRegister checks that Shiori overwrites Discord's commands only when a field it sets differs. An overwrite that
// changes a command makes Discord refuse it from clients that haven't reloaded it, so a restart must not change them.
// Discord answers with the commands in its own order and with fields Shiori never sets.
func TestRegister(t *testing.T) {
	d := fakeDiscord(t)
	if err := commands.Register(d.session, "app"); err != nil {
		t.Fatal(err)
	}
	d.take()
	d.mu.Lock()
	raw := []byte(d.registered)
	d.mu.Unlock()
	var definitions []discordgo.ApplicationCommand
	if err := json.Unmarshal(raw, &definitions); err != nil || len(definitions) == 0 {
		t.Fatalf("expected Discord to receive commands, got %s: %v", raw, err)
	}
	for _, command := range definitions {
		for _, option := range command.Options {
			if option.Required {
				t.Errorf("/%s: option %s is required", command.Name, option.Name)
			}
		}
	}

	registered := func(change func([]map[string]any)) string {
		var list []map[string]any
		if err := json.Unmarshal(raw, &list); err != nil {
			t.Fatal(err)
		}
		for i, command := range list {
			command["id"], command["application_id"], command["version"] = strconv.Itoa(i+1), "app", "1"
			command["type"], command["nsfw"], command["default_member_permissions"] = 1, false, nil
			command["integration_types"], command["contexts"] = []int{0}, []int{0, 1, 2}
		}
		change(list)
		slices.Reverse(list)
		out, _ := json.Marshal(list)
		return string(out)
	}
	logOptions := func(list []map[string]any) []any {
		i := slices.IndexFunc(list, func(command map[string]any) bool { return command["name"] == "log" })
		return list[i]["options"].([]any)
	}
	cases := []struct {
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
		{"a command of another type", registered(func(list []map[string]any) {
			list[0]["type"] = 2
		}), true},
	}
	var ours any
	_ = json.Unmarshal(raw, &ours)
	for _, path := range leaves(ours, nil) {
		cases = append(cases, struct {
			name, registered string
			overwrite        bool
		}{"changed " + fmt.Sprint(path), registered(func(list []map[string]any) {
			var parent any = list
			for _, step := range path[:len(path)-1] {
				parent = index(parent, step)
			}
			last := path[len(path)-1]
			switch value := index(parent, last).(type) {
			case string:
				set(parent, last, value+"x")
			case float64:
				set(parent, last, value+1)
			case bool:
				set(parent, last, !value)
			}
		}), true})
	}
	for _, each := range cases {
		d.mu.Lock()
		d.registered = each.registered
		d.mu.Unlock()
		if err := commands.Register(d.session, "app"); err != nil {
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

// leaves returns the path to every value in decoded JSON that isn't empty: the fields Shiori sets on its commands.
func leaves(value any, path []any) [][]any {
	var out [][]any
	switch value := value.(type) {
	case []any:
		for i, each := range value {
			out = append(out, leaves(each, append(slices.Clip(path), i))...)
		}
	case map[string]any:
		for key, each := range value {
			out = append(out, leaves(each, append(slices.Clip(path), key))...)
		}
	case string, float64, bool:
		if value != "" && value != 0.0 && value != false {
			out = append(out, path)
		}
	}
	return out
}

func index(parent, step any) any {
	if list, ok := parent.([]map[string]any); ok {
		return list[step.(int)]
	}
	if list, ok := parent.([]any); ok {
		return list[step.(int)]
	}
	return parent.(map[string]any)[step.(string)]
}

func set(parent, step, value any) {
	if list, ok := parent.([]any); ok {
		list[step.(int)] = value
		return
	}
	parent.(map[string]any)[step.(string)] = value
}
