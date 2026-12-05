package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

const (
	badgesNamespace = `package badges

import perms "github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"

var Permissions = perms.MustDefine("badge", perms.Relations{"holders": {perms.Users}}, nil)
`
	permissionModel = `package permissionmodel

import (
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/badges"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

func New() (permissions.Model, error) {
	return permissions.NewModel(authz.Permissions, badges.Permissions)
}
`
	authzNamespace = `package authz

import "github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"

var Permissions = permissions.MustDefine("app", nil, nil)
`
)

func TestAnalyzePermissionNamespaces(t *testing.T) {
	cases := []struct {
		name  string
		files map[string]string
		want  []string
	}{
		{
			name: "every feature namespace registered",
			files: map[string]string{
				"services/tadoku-api/features/authz/authz_permissions.go":   authzNamespace,
				"services/tadoku-api/features/badges/badges_permissions.go": badgesNamespace,
			},
		},
		{
			name: "feature namespace missing from the model",
			files: map[string]string{
				"services/tadoku-api/features/authz/authz_permissions.go":   authzNamespace,
				"services/tadoku-api/features/badges/badges_permissions.go": badgesNamespace,
				"services/tadoku-api/features/trophies/trophies_permissions.go": `package trophies

import "github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"

var Permissions = permissions.MustDefine("trophy", nil, nil)
`,
			},
			want: []string{"permission-namespace-unregistered"},
		},
		{
			name: "namespace defined in another feature's permissions file",
			files: map[string]string{
				"services/tadoku-api/features/authz/authz_permissions.go":     authzNamespace,
				"services/tadoku-api/features/badges/contests_permissions.go": badgesNamespace,
			},
			want: []string{"permission-namespace-location"},
		},
		{
			name: "namespace defined outside a feature",
			files: map[string]string{
				"services/tadoku-api/features/authz/authz_permissions.go":   authzNamespace,
				"services/tadoku-api/features/badges/badges_permissions.go": badgesNamespace,
				"services/tadoku-api/app/contests/contests.go": `package contests

import "github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"

var contests = permissions.MustDefine("contest", nil, nil)
`,
			},
			want: []string{"permission-namespace-location"},
		},
		{
			name: "namespace built inside a function",
			files: map[string]string{
				"services/tadoku-api/features/authz/authz_permissions.go": authzNamespace,
				"services/tadoku-api/features/badges/badges_permissions.go": badgesNamespace + `
func trophies() perms.Namespace {
	return perms.MustDefine("trophy", nil, nil)
}
`,
			},
			want: []string{"permission-namespace-location"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fset := token.NewFileSet()
			files := map[string]*ast.File{}
			tc.files[permissionModelPath] = permissionModel
			for name, source := range tc.files {
				file, err := parser.ParseFile(fset, name, source, 0)
				if err != nil {
					t.Fatalf("parse %s: %v", name, err)
				}
				files[name] = file
			}

			var got []string
			for _, f := range analyzePermissionNamespaces(files) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, tc.want) {
				t.Errorf("rules = %q, want %q", got, tc.want)
			}
		})
	}
}
