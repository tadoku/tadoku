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
			name: "routes hidden behind constants, variables and other packages",
			path: api + "transport/http/router.go",
			source: "package http\n\nimport \"net/http\"\n\n" +
				"const prefix = \"GET /test\"\n\nconst route = prefix + \"/x\"\n\n" +
				"var dynamic = \"GET /y\"\n\nfunc f(mux *Mux) {\n\tmux.Handle(route, nil)\n" +
				"\tmux.Handle(dynamic, nil)\n\tmux.Handle(routes.Admin, nil)\n}\n",
			want: []string{"production-route", "production-route", "production-route"},
		},
		{
			name: "a pattern forwarded outside the registrar",
			path: api + "app/debug.go",
			source: "package app\n\nfunc register(mux *Mux, pattern string) {\n\tmux.HandleFunc(pattern, nil)\n}\n\n" +
				"func log(handler *Handler, ctx context.Context, record Record) {\n\thandler.Handle(ctx, record)\n}\n",
			want: []string{"production-route"},
		},
		{
			name: "a route constant from another file in HTTP code without the net/http import",
			path: api + "transport/http/debug.go",
			source: "package http\n\nfunc f(router *Router, handler Handler) {\n" +
				"\trouter.Handle(debugRoute, handler)\n}\n",
			want: []string{"production-route"},
		},
		{
			name: "a log handler forwarding a derived context outside HTTP code",
			path: api + "infra/observability/handler.go",
			source: "package observability\n\nimport \"log/slog\"\n\n" +
				"func f(handler slog.Handler, record slog.Record) {\n\tctx := context.Background()\n" +
				"\t_ = handler.Handle(ctx, record)\n}\n",
		},
		{
			name:   "a probe behind a constant",
			path:   api + "transport/http/router.go",
			source: "package http\n\nconst live = \"GET /livez\"\n\nfunc f(mux *Mux) {\n\tmux.Handle(live, nil)\n}\n",
		},
		{
			name: "probes, generated routes and test routers",
			path: api + "transport/http/router.go",
			source: "package http\n\nfunc f(mux *Mux, pattern string) {\n\tmux.HandleFunc(\"GET /livez\", nil)\n" +
				"\tmux.Handle(\"GET /readyz\", nil)\n\tmux.Handle(pattern, nil)\n}\n",
		},
		{
			name: "metrics-port routes outside a composition root",
			path: api + "transport/http/router.go",
			source: "package http\n\nfunc f(mux *Mux) {\n\tmux.Handle(\"/\", nil)\n" +
				"\tmux.HandleFunc(\"/debug/pprof/\", nil)\n}\n",
			want: []string{"production-route", "production-route"},
		},
		{
			name: "metrics-port routes in a composition root",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nfunc f(mux *Mux) {\n\tmux.Handle(\"/\", nil)\n" +
				"\tmux.HandleFunc(\"/debug/pprof/\", nil)\n\tmux.HandleFunc(\"/debug/pprof/profile\", nil)\n}\n",
		},
		{
			name:   "a business route in a composition root",
			path:   api + "cmd/tadoku-api/main.go",
			source: "package main\n\nfunc f(mux *Mux) {\n\tmux.HandleFunc(\"GET /debug/users\", nil)\n}\n",
			want:   []string{"production-route"},
		},
		{
			name:   "test endpoint on a test router",
			path:   api + "e2e/api_test.go",
			source: "package e2e\n\nfunc f(handler *Router) {\n\thandler.HandleFunc(\"GET /test/banned\", nil)\n}\n",
		},
	})
}
