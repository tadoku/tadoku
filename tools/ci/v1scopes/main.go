package main

import (
	"fmt"
	"os"
	"slices"

	"github.com/getkin/kin-openapi/openapi3"
)

// main fails when a token that the base revision of the public API v1 document admits to an operation is
// refused by the head revision: every security alternative of the base operation must keep a head alternative that
// needs no other scope. oasdiff does not report security changes.
//
// Usage: v1scopes <base openapi.yaml> <head openapi.yaml>
func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: v1scopes <base openapi.yaml> <head openapi.yaml>")
		os.Exit(2)
	}
	base, err := load(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	head, err := load(os.Args[2])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	tightened := tightenings(base, head)
	for _, message := range tightened {
		fmt.Println(message)
	}
	if len(tightened) > 0 {
		os.Exit(1)
	}
}

func load(path string) (*openapi3.T, error) {
	document, err := openapi3.NewLoader().LoadFromFile(path)
	if err != nil {
		return nil, fmt.Errorf("load %s: %w", path, err)
	}
	return document, nil
}

// tightenings lists each operation of base whose security a token can no longer satisfy in head. An operation missing
// from head is oasdiff's to report.
func tightenings(base, head *openapi3.T) []string {
	var messages []string
	for route, item := range base.Paths.Map() {
		headItem := head.Paths.Value(route)
		if headItem == nil {
			continue
		}
		for method, operation := range item.Operations() {
			headOperation := headItem.GetOperation(method)
			if headOperation == nil {
				continue
			}
			kept := security(head, headOperation)
			for _, alternative := range security(base, operation) {
				if !slices.ContainsFunc(kept, func(candidate openapi3.SecurityRequirement) bool {
					return satisfies(alternative, candidate)
				}) {
					messages = append(messages, fmt.Sprintf(
						"%s %s: a token with %v is no longer admitted",
						method,
						route,
						map[string][]string(alternative),
					))
				}
			}
		}
	}
	slices.Sort(messages)
	return messages
}

// security returns the operation's effective security alternatives. No alternative at all means the operation needs no
// credential, which is the one alternative that needs nothing.
func security(document *openapi3.T, operation *openapi3.Operation) openapi3.SecurityRequirements {
	requirements := document.Security
	if operation.Security != nil {
		requirements = *operation.Security
	}
	if len(requirements) == 0 {
		return openapi3.SecurityRequirements{{}}
	}
	return requirements
}

// satisfies reports whether a token meeting have also meets want: want names no scheme or scope that have lacks.
func satisfies(have, want openapi3.SecurityRequirement) bool {
	for scheme, scopes := range want {
		granted, ok := have[scheme]
		if !ok {
			return false
		}
		for _, scope := range scopes {
			if !slices.Contains(granted, scope) {
				return false
			}
		}
	}
	return true
}
