package http

import (
	"context"
	"errors"
	"strings"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	callbackopenapi "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/callback"
)

// OauthProxyTokenCheck answers Oathkeeper's bearer_token callback. Any token that is not live answers as a guest, so
// the /api/v1 handler, not Oathkeeper, refuses it with the contract's 401.
func (s *server) OauthProxyTokenCheck(
	ctx context.Context,
	request callbackopenapi.OauthProxyTokenCheckRequestObject,
) (callbackopenapi.OauthProxyTokenCheckResponseObject, error) {
	var branch, authorization string
	if request.Params.XDevBranch != nil {
		branch = *request.Params.XDevBranch
	}
	if request.Params.Authorization != nil {
		authorization = *request.Params.Authorization
	}
	scheme, token, _ := strings.Cut(authorization, " ")
	if !strings.EqualFold(scheme, "Bearer") {
		token = ""
	}

	accessToken, found, err := s.application.OAuthCheckToken(ctx, branch, token)
	if errors.Is(err, api.ErrIdentityTenantNotServed) {
		return callbackopenapi.OauthProxyTokenCheck421JSONResponse{Message: err.Error()}, nil
	}
	if err != nil {
		s.logOperationError(ctx, "check OAuth access token", err)
		return nil, err
	}

	response := callbackopenapi.OauthProxyTokenCheck200JSONResponse{Subject: "guest"}
	if found {
		scopes := make([]string, 0, len(accessToken.Scopes))
		for _, scope := range accessToken.Scopes {
			scopes = append(scopes, string(scope))
		}
		response.Subject = accessToken.UserID.String()
		response.Extra.Oauth = &callbackopenapi.OauthProxyAccessToken{
			TokenId: accessToken.ID,
			AppId:   accessToken.AppID,
			Scopes:  scopes,
		}
	}
	return response, nil
}
