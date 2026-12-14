package http

import (
	"context"
	"errors"
	stdhttp "net/http"
	"strings"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	oauthserver "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var _ oauthserver.StrictServerInterface = oauthProtocolServer{}

// oauthProtocolServer serves the OAuth protocol endpoints at the issuer, which answer in RFC 6749's error format.
type oauthProtocolServer struct {
	*server
}

type oauthTokenInputKey struct{}

type oauthTokenInput struct {
	authorization string
	ambiguous     bool
}

// withOAuthTokenInput keeps what the generated form binding drops: the client's Authorization header, which
// Oathkeeper forwards as X-Client-Authorization because its own token replaces Authorization, and whether a
// parameter repeats or arrives in the URL query.
func withOAuthTokenInput(next oauthserver.StrictHandlerFunc, _ string) oauthserver.StrictHandlerFunc {
	return func(ctx context.Context, w stdhttp.ResponseWriter, r *stdhttp.Request, request any) (any, error) {
		input := oauthTokenInput{
			authorization: r.Header.Get("X-Client-Authorization"),
			ambiguous:     r.URL.RawQuery != "",
		}
		for _, values := range r.PostForm {
			input.ambiguous = input.ambiguous || len(values) > 1
		}
		return next(context.WithValue(ctx, oauthTokenInputKey{}, input), w, r, request)
	}
}

func (s oauthProtocolServer) OAuthToken(
	ctx context.Context,
	request oauthserver.OAuthTokenRequestObject,
) (oauthserver.OAuthTokenResponseObject, error) {
	input, _ := ctx.Value(oauthTokenInputKey{}).(oauthTokenInput)
	form := request.Body
	tokens, err := s.application.OAuthToken(ctx, api.OAuthClientCredentials{
		Authorization: input.authorization,
		FormID:        formValue(form.ClientId),
		FormSecret:    formValue(form.ClientSecret),
	}, api.OAuthTokenRequest{
		Ambiguous:    input.ambiguous,
		GrantType:    form.GrantType,
		Code:         formValue(form.Code),
		RedirectURI:  formValue(form.RedirectUri),
		CodeVerifier: formValue(form.CodeVerifier),
	})
	if err != nil {
		s.logOperationError(ctx, "OAuth token", err)
		return nil, err
	}
	scopes := make([]string, len(tokens.Scopes))
	for i, scope := range tokens.Scopes {
		scopes[i] = string(scope)
	}
	return oauthserver.OAuthToken200JSONResponse{Body: oauthserver.TokenResponse{
		AccessToken:  tokens.AccessToken,
		TokenType:    oauthserver.Bearer,
		ExpiresIn:    tokens.ExpiresIn,
		RefreshToken: tokens.RefreshToken,
		Scope:        strings.Join(scopes, " "),
	}}, nil
}

func (s oauthProtocolServer) OAuthMetadata(
	ctx context.Context,
	_ oauthserver.OAuthMetadataRequestObject,
) (oauthserver.OAuthMetadataResponseObject, error) {
	issuer, err := s.application.OAuthIssuer(ctx)
	if err != nil {
		s.logOperationError(ctx, "OAuth metadata", err)
		return nil, err
	}
	return oauthserver.OAuthMetadata200JSONResponse{
		Issuer:                issuer,
		AuthorizationEndpoint: issuer + "/oauth/authorize",
		TokenEndpoint:         issuer + "/oauth/token",
		ScopesSupported: []oauthserver.Scope{
			oauthserver.ProfileRead, oauthserver.LogsRead, oauthserver.LogsWrite,
		},
		ResponseTypesSupported:                     []string{"code"},
		ResponseModesSupported:                     []string{"query"},
		GrantTypesSupported:                        []string{"authorization_code"},
		TokenEndpointAuthMethodsSupported:          []string{"none", "client_secret_basic", "client_secret_post"},
		CodeChallengeMethodsSupported:              []string{"S256"},
		AuthorizationResponseIssParameterSupported: true,
	}, nil
}

// writeOAuthProtocolError answers in RFC 6749's format: error carries the OAuth error code and error_description
// the reason. A hidden endpoint answers 404 without a body.
func writeOAuthProtocolError(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
	status := errorStatus(request.Context(), err)
	code, _, coded := errx.Code(err)
	description := err.Error()
	switch {
	case status == stdhttp.StatusNotFound:
		w.WriteHeader(status)
		return
	case coded:
	case status == stdhttp.StatusBadRequest:
		code = "invalid_request"
	case status == stdhttp.StatusServiceUnavailable || status == stdhttp.StatusTooManyRequests:
		code = "temporarily_unavailable"
	default:
		code, description = "server_error", "the server could not answer the request"
	}
	basic := strings.HasPrefix(request.Header.Get("X-Client-Authorization"), "Basic")
	if status == stdhttp.StatusUnauthorized && basic {
		w.Header().Set("WWW-Authenticate", `Basic realm="tadoku"`)
	}
	writeJSON(w, status, oauthserver.ErrorResponse{Error: code, ErrorDescription: &description})
}

// writeOAuthProtocolRequestError answers a token request the generated binding could not read: 404 while the
// endpoint is hidden from guests, otherwise invalid_request.
func (s oauthProtocolServer) writeOAuthProtocolRequestError(
	w stdhttp.ResponseWriter,
	request *stdhttp.Request,
	err error,
) {
	var tooLarge *stdhttp.MaxBytesError
	if admitErr := s.application.AdmitOAuthProtocol(request.Context()); admitErr != nil {
		err = admitErr
	} else if !errors.As(err, &tooLarge) {
		err = errx.NewInvalidInputError("the request body is not a valid form")
	}
	s.logOperationError(request.Context(), "OAuth request", err)
	writeOAuthProtocolError(w, request, err)
}

func formValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

// withNoStore marks every OAuth protocol response, errors included, as not cacheable (RFC 6749 5.1).
func withNoStore(next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}
