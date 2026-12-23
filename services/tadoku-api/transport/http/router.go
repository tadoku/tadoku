package http

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	stdhttp "net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	callbackopenapi "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/callback"
	oauthserver "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/oauth"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

type Router struct {
	rootMux         *stdhttp.ServeMux
	protectedRoutes *routeRegistrar
}

type routeRegistrar struct {
	rootMux     *stdhttp.ServeMux
	mux         *stdhttp.ServeMux
	handler     stdhttp.Handler
	tokenRoutes *routeRegistrar
}

func (r *routeRegistrar) Handle(pattern string, handler stdhttp.Handler) {
	r.mux.Handle(pattern, handler)
	if r.tokenRoutes != nil && (pattern == "GET /emails" || pattern == "GET /emails/{id}") {
		r.tokenRoutes.mux.Handle(pattern, handler)
		r.rootMux.Handle(pattern, stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, request *stdhttp.Request) {
			if _, ok := emailAccessToken(request); ok {
				r.tokenRoutes.handler.ServeHTTP(w, request)
				return
			}
			r.handler.ServeHTTP(w, request)
		}))
		return
	}
	r.rootMux.Handle(pattern, r.handler)
}

func (r *routeRegistrar) HandleFunc(pattern string, handler func(stdhttp.ResponseWriter, *stdhttp.Request)) {
	r.Handle(pattern, stdhttp.HandlerFunc(handler))
}

func (r *routeRegistrar) ServeHTTP(w stdhttp.ResponseWriter, request *stdhttp.Request) {
	r.mux.ServeHTTP(w, request)
}

type server struct {
	application            *api.Application
	logger                 *slog.Logger
	identityTrustedProxies []netip.Prefix
}

type HandlerOption func(*server)

func WithIdentityTrustedProxies(prefixes []netip.Prefix) HandlerOption {
	return func(s *server) { s.identityTrustedProxies = append([]netip.Prefix(nil), prefixes...) }
}

var (
	_ openapi.StrictServerInterface         = (*server)(nil)
	_ callbackopenapi.StrictServerInterface = (*server)(nil)
)

func (r *Router) Handle(pattern string, handler stdhttp.Handler) {
	r.protectedRoutes.Handle(pattern, handler)
}

func (r *Router) HandleFunc(pattern string, handler func(stdhttp.ResponseWriter, *stdhttp.Request)) {
	r.Handle(pattern, stdhttp.HandlerFunc(handler))
}

func (r *Router) ServeHTTP(w stdhttp.ResponseWriter, request *stdhttp.Request) {
	r.rootMux.ServeHTTP(w, request)
}

func NewHandler(
	application *api.Application,
	ready func(context.Context) error,
	timeout time.Duration,
	registerer prometheus.Registerer,
	logger *slog.Logger,
	authenticate func(stdhttp.Handler) stdhttp.Handler,
	rejectBanned func(stdhttp.Handler) stdhttp.Handler,
	authenticateCallback func(stdhttp.Handler) stdhttp.Handler,
	options ...HandlerOption,
) (*Router, error) {
	if application == nil || ready == nil {
		return nil, fmt.Errorf("application and readiness are required")
	}
	if timeout <= 0 {
		return nil, fmt.Errorf("request timeout must be positive")
	}
	if registerer == nil {
		return nil, fmt.Errorf("metrics registerer is required")
	}
	if logger == nil {
		return nil, fmt.Errorf("logger is required")
	}
	if authenticate == nil {
		return nil, fmt.Errorf("authentication middleware is required")
	}
	if rejectBanned == nil {
		return nil, fmt.Errorf("banned-user middleware is required")
	}
	if authenticateCallback == nil {
		return nil, fmt.Errorf("callback authentication middleware is required")
	}

	requestDuration, err := newRequestDuration(registerer)
	if err != nil {
		return nil, err
	}
	router := &Router{
		rootMux: stdhttp.NewServeMux(),
	}

	protectedRoutes := &routeRegistrar{
		rootMux: router.rootMux,
		mux:     stdhttp.NewServeMux(),
	}
	applicationHandler := stdhttp.Handler(protectedRoutes)
	applicationHandler = rejectBanned(applicationHandler)
	applicationHandler = separateAccessTokens(applicationHandler)
	applicationHandler = authenticate(applicationHandler)
	applicationHandler = withPanicRecovery(logger, applicationHandler)
	protectedRoutes.handler = withRequestBodyLimit(observe(
		patternRouteLabel,
		timeout,
		applicationHandler,
		requestDuration,
		logger,
	))
	router.protectedRoutes = protectedRoutes

	callbackRoutes := &routeRegistrar{
		rootMux: router.rootMux,
		mux:     stdhttp.NewServeMux(),
	}
	callbackHandler := authenticateCallback(withStorableText(writeResponseError, callbackRoutes.ServeHTTP))
	callbackHandler = withPanicRecovery(logger, callbackHandler)
	callbackRoutes.handler = withRequestBodyLimit(observe(
		patternRouteLabel,
		timeout,
		callbackHandler,
		requestDuration,
		logger,
	))
	router.rootMux.HandleFunc("GET /livez", func(w stdhttp.ResponseWriter, _ *stdhttp.Request) {
		_, _ = w.Write([]byte("ok"))
	})
	router.rootMux.Handle("GET /readyz", withRequestTimeout(timeout, readinessHandler(ready)))

	apiServer := &server{
		application: application,
		logger:      logger,
	}
	for _, option := range options {
		option(apiServer)
	}
	tokenRoutes := &routeRegistrar{rootMux: router.rootMux, mux: stdhttp.NewServeMux()}
	tokenHandler := apiServer.authenticateEmailToken(tokenRoutes)
	tokenHandler = withPanicRecovery(logger, tokenHandler)
	tokenRoutes.handler = withRequestBodyLimit(observe(
		patternRouteLabel, timeout, tokenHandler, requestDuration, logger,
	))
	protectedRoutes.tokenRoutes = tokenRoutes

	strictServer := openapi.NewStrictHandlerWithOptions(
		apiServer,
		[]openapi.StrictMiddlewareFunc{apiServer.withIdentityRequest},
		openapi.StrictHTTPServerOptions{
			RequestErrorHandlerFunc: func(w stdhttp.ResponseWriter, _ *stdhttp.Request, err error) {
				writeRequestError(w, err)
			},
			ResponseErrorHandlerFunc: func(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
				writeResponseError(w, request, err)
			},
		},
	)
	openapi.HandlerWithOptions(strictServer, openapi.StdHTTPServerOptions{
		BaseRouter: oauthAccountRoutes{routeRegistrar: protectedRoutes, server: apiServer},
		Middlewares: []openapi.MiddlewareFunc{
			withJSONCharsetCompatibility,
		},
		ErrorHandlerFunc: func(w stdhttp.ResponseWriter, _ *stdhttp.Request, err error) {
			message := err.Error()
			var parameterError *openapi.InvalidParamFormatError
			if errors.As(err, &parameterError) {
				message = fmt.Sprintf("Invalid format for parameter %s", parameterError.ParamName)
			}
			writeJSON(w, stdhttp.StatusBadRequest, map[string]string{"message": message})
		},
	})
	callbackStrictServer := callbackopenapi.NewStrictHandlerWithOptions(
		apiServer,
		nil,
		callbackopenapi.StrictHTTPServerOptions{
			RequestErrorHandlerFunc: func(w stdhttp.ResponseWriter, _ *stdhttp.Request, err error) {
				writeRequestError(w, err)
			},
			ResponseErrorHandlerFunc: func(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
				writeResponseError(w, request, err)
			},
		},
	)
	callbackopenapi.HandlerWithOptions(callbackStrictServer, callbackopenapi.StdHTTPServerOptions{
		BaseRouter: callbackRoutes,
		Middlewares: []callbackopenapi.MiddlewareFunc{
			withJSONCharsetCompatibility,
		},
		ErrorHandlerFunc: func(w stdhttp.ResponseWriter, _ *stdhttp.Request, err error) {
			writeJSON(w, stdhttp.StatusBadRequest, map[string]string{"message": err.Error()})
		},
	})
	v1API := v1Server{apiServer}
	v1StrictServer := v1.NewStrictHandlerWithOptions(
		v1API,
		nil,
		v1.StrictHTTPServerOptions{
			RequestErrorHandlerFunc: func(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
				var tooLarge *stdhttp.MaxBytesError
				if errors.As(err, &tooLarge) {
					w.WriteHeader(stdhttp.StatusRequestEntityTooLarge)
					return
				}
				writeV1Error(w, request, errx.NewInvalidInputError("invalid request"))
			},
			ResponseErrorHandlerFunc: writeV1Error,
		},
	)
	v1.HandlerWithOptions(v1StrictServer, v1.StdHTTPServerOptions{
		BaseURL:    "/v1",
		BaseRouter: v1Routes{routeRegistrar: protectedRoutes, server: v1API},
		ErrorHandlerFunc: func(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
			writeV1Error(w, request, errx.NewInvalidInputError("invalid request"))
		},
	})
	oauthAPI := oauthProtocolServer{apiServer}
	oauthStrictServer := oauthserver.NewStrictHandlerWithOptions(
		oauthAPI,
		[]oauthserver.StrictMiddlewareFunc{oauthAPI.withOAuthTokenInput},
		oauthserver.StrictHTTPServerOptions{
			RequestErrorHandlerFunc:  oauthAPI.writeOAuthProtocolRequestError,
			ResponseErrorHandlerFunc: writeOAuthProtocolError,
		},
	)
	oauthserver.HandlerWithOptions(oauthStrictServer, oauthserver.StdHTTPServerOptions{
		BaseRouter:       protectedRoutes,
		Middlewares:      []oauthserver.MiddlewareFunc{withNoStore, withJSONCharsetCompatibility},
		ErrorHandlerFunc: oauthAPI.writeOAuthProtocolRequestError,
	})

	return router, nil
}

// v1Routes registers every /api/v1 route behind admitV1, so admission runs before the generated wrapper decodes the
// route's parameters or body, and refuses unstorable text after it.
type v1Routes struct {
	*routeRegistrar
	server v1Server
}

func (r v1Routes) HandleFunc(pattern string, handler func(stdhttp.ResponseWriter, *stdhttp.Request)) {
	r.routeRegistrar.HandleFunc(pattern, r.server.admitV1(pattern, withStorableText(writeV1Error, handler)))
}

// separateAccessTokens keeps OAuth access tokens and browser sessions apart: a route under /v1/ admits only a JWT that
// carries an access token, answering anything else with the v1 contract's 401 before any parameter is decoded, and
// every other route refuses such a JWT. The pattern the root mux matched names the route, so an unclean path cannot
// pass for another.
func separateAccessTokens(next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		_, route, _ := strings.Cut(r.Pattern, " ")
		user := identity.FromContext(r.Context())
		token := user != nil && user.Token != nil
		if v1Route := strings.HasPrefix(route, "/v1/"); v1Route != token {
			if v1Route {
				w.Header().Set("WWW-Authenticate", "Bearer")
			}
			w.WriteHeader(stdhttp.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func withRequestTimeout(timeout time.Duration, next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func readinessHandler(ready func(context.Context) error) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		w.Header().Set("Content-Type", "application/json")
		if err := ready(r.Context()); err != nil {
			w.WriteHeader(stdhttp.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"not_ready","checks":[{"name":"postgres","status":"failed"}]}`))
			return
		}

		_, _ = w.Write([]byte(`{"status":"ready","checks":[{"name":"postgres","status":"ok"}]}`))
	})
}

func withJSONCharsetCompatibility(next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		next.ServeHTTP(&jsonCharsetResponseWriter{ResponseWriter: w}, r)
	})
}

type jsonCharsetResponseWriter struct {
	stdhttp.ResponseWriter
}

func (w *jsonCharsetResponseWriter) WriteHeader(status int) {
	if w.Header().Get("Content-Type") == "application/json" {
		w.Header().Set("Content-Type", "application/json; charset=UTF-8")
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *jsonCharsetResponseWriter) Unwrap() stdhttp.ResponseWriter {
	return w.ResponseWriter
}

func writeJSON(w stdhttp.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=UTF-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// oauthAccountRoutes registers every /identity/oauth/ route behind api.AdmitOAuthAccount and every
// /profile/oauth-apps route behind api.AdmitOAuthAdmin, so a request for a hidden route answers 404, and one from
// anyone but an administrator 403, before its parameters or body are decoded. It refuses unstorable text on every
// route.
type oauthAccountRoutes struct {
	*routeRegistrar
	server *server
}

func (r oauthAccountRoutes) HandleFunc(pattern string, handler func(stdhttp.ResponseWriter, *stdhttp.Request)) {
	handler = withStorableText(writeResponseError, handler)
	_, route, _ := strings.Cut(pattern, " ")
	if strings.HasPrefix(route, "/profile/oauth-apps") {
		r.routeRegistrar.HandleFunc(pattern, func(w stdhttp.ResponseWriter, request *stdhttp.Request) {
			if err := r.server.application.AdmitOAuthAdmin(request.Context()); err != nil {
				r.server.logOperationError(request.Context(), "admit OAuth admin request", err)
				writeResponseError(w, request, err)
				return
			}
			handler(w, request)
		})
		return
	}
	if !strings.HasPrefix(route, "/identity/oauth/") {
		r.routeRegistrar.HandleFunc(pattern, handler)
		return
	}
	r.routeRegistrar.HandleFunc(pattern, func(w stdhttp.ResponseWriter, request *stdhttp.Request) {
		cookies := api.IdentityCookieHeader(strings.Join(request.Header.Values("Cookie"), "; "))
		if err := r.server.application.AdmitOAuthAccount(request.Context(), cookies); err != nil {
			r.server.logOperationError(request.Context(), "admit OAuth account request", err)
			writeResponseError(w, request, err)
			return
		}
		handler(w, request)
	})
}
