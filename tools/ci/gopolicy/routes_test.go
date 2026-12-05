package main

import "testing"

func TestAnalyzeProductionRoutes(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "hand-registered business and test routes",
			path: api + "transport/http/router.go",
			source: "package http\n\nfunc f(mux *Mux) {\n\tmux.HandleFunc(\"GET /test/authentication\", nil)\n" +
				"\tmux.Handle(\"POST /emails/send\", nil)\n}\n",
			want: []string{"production-route", "production-route"},
		},
		{
			name: "probes, generated routes and test routers",
			path: api + "transport/http/router.go",
			source: "package http\n\nfunc f(mux *Mux, pattern string) {\n\tmux.HandleFunc(\"GET /livez\", nil)\n" +
				"\tmux.Handle(\"GET /readyz\", nil)\n\tmux.Handle(pattern, nil)\n}\n",
		},
		{
			name:   "test endpoint on a test router",
			path:   api + "e2e/api_test.go",
			source: "package e2e\n\nfunc f(handler *Router) {\n\thandler.HandleFunc(\"GET /test/banned\", nil)\n}\n",
		},
	})
}
