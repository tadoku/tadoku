package bot

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"
)

var ErrNotLinked = errors.New("not linked to Tadoku")

// Config names the Tadoku issuer and API, Shiori's app credentials, and the HTTP client to reach them with.
type Config struct {
	Issuer, API            string
	ClientID, ClientSecret string
	HTTP                   *http.Client
}

// Bot acts for linked Discord users. Each user's requests run one at a time, so two commands never spend the same
// refresh token.
type Bot struct {
	oauth      oauth2.Config
	api        string
	web        string
	revocation string
	http       *http.Client
	store      *Store
	users      sync.Map
	reads      sync.Map
	cached     struct {
		sync.Mutex
		options Options
		at      time.Time
	}
}

// User is the Tadoku account a Discord user linked.
type User struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
}

// New reads the issuer's RFC 8414 metadata document for its endpoints. Log pages are on the API's origin, where the
// web app serves them.
func New(ctx context.Context, config Config, store *Store) (*Bot, error) {
	client := config.HTTP
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	var metadata struct {
		Issuer                      string `json:"issuer"`
		TokenEndpoint               string `json:"token_endpoint"`
		DeviceAuthorizationEndpoint string `json:"device_authorization_endpoint"`
		RevocationEndpoint          string `json:"revocation_endpoint"`
	}
	request, err := http.NewRequestWithContext(ctx, "GET", config.Issuer+"/.well-known/oauth-authorization-server", nil)
	if err != nil {
		return nil, err
	}
	if err := send(client, request, http.StatusOK, &metadata); err != nil {
		return nil, fmt.Errorf("metadata: %w", err)
	}
	if metadata.Issuer != config.Issuer || metadata.DeviceAuthorizationEndpoint == "" {
		return nil, fmt.Errorf("metadata: issuer %q without the device grant", metadata.Issuer)
	}
	api, err := url.Parse(config.API)
	if err != nil || api.Host == "" {
		return nil, fmt.Errorf("API %q is not a URL", config.API)
	}
	return &Bot{
		oauth: oauth2.Config{
			ClientID:     config.ClientID,
			ClientSecret: config.ClientSecret,
			Endpoint: oauth2.Endpoint{
				TokenURL:      metadata.TokenEndpoint,
				DeviceAuthURL: metadata.DeviceAuthorizationEndpoint,
				AuthStyle:     oauth2.AuthStyleInHeader,
			},
			Scopes: []string{"profile:read", "logs:write"},
		},
		api:        strings.TrimSuffix(config.API, "/"),
		web:        api.Scheme + "://" + api.Host,
		revocation: metadata.RevocationEndpoint,
		http:       client,
		store:      store,
	}, nil
}

func (b *Bot) context(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, b.http)
}

// lock waits for the user's turn and returns the function that ends it, or gives up when ctx ends.
func (b *Bot) lock(ctx context.Context, discordID string) (func(), error) {
	value, _ := b.users.LoadOrStore(discordID, make(chan struct{}, 1))
	turn := value.(chan struct{})
	select {
	case turn <- struct{}{}:
		return func() { <-turn }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// StartLink asks Tadoku for a device sign-in. Show the user its VerificationURI and UserCode privately, then call
// FinishLink. golang.org/x/oauth2 sends only the client ID to this endpoint, so the secret goes in the form, as
// client_secret_post.
func (b *Bot) StartLink(ctx context.Context, discordID string) (*oauth2.DeviceAuthResponse, error) {
	return b.oauth.DeviceAuth(b.context(ctx), oauth2.SetAuthURLParam("client_secret", b.oauth.ClientSecret))
}

// FinishLink polls until the user allows or denies the sign-in, then stores the connection and returns whom it
// links. A user who links again replaces their connection.
func (b *Bot) FinishLink(ctx context.Context, discordID string, started *oauth2.DeviceAuthResponse) (User, error) {
	token, err := b.pollLink(ctx, started)
	if err != nil {
		return User{}, err
	}
	user, err := b.linkedUser(ctx, token, started.Expiry)
	if err != nil {
		return User{}, err
	}
	unlock, _ := b.lock(context.WithoutCancel(ctx), discordID)
	defer unlock()
	return user, b.store.save(ctx, discordID, user, token)
}

// linkedUser asks Tadoku whose tokens these are. Tadoku already lists the app as connected, so after a 429, a 5xx or
// a failed request it asks again, less often each time, for at least a minute or until the code would have expired,
// whichever is later. Report the last failure as text so a timeout does not read as the code expiring.
func (b *Bot) linkedUser(ctx context.Context, token *oauth2.Token, until time.Time) (User, error) {
	if minimum := time.Now().Add(time.Minute); until.Before(minimum) {
		until = minimum
	}
	var user User
	for backoff := 5 * time.Second; ; backoff = min(2*backoff, time.Minute) {
		err := b.call(ctx, token, "GET", "/me", nil, http.StatusOK, &user)
		if err == nil || ctx.Err() != nil {
			return user, err
		}
		status, answered := errors.AsType[statusError](err)
		refused := answered && status.code != http.StatusTooManyRequests && status.code < http.StatusInternalServerError
		wait := max(backoff, status.retryAfter)
		if refused || time.Until(until) < wait {
			return user, fmt.Errorf("read the linked user: %v", err)
		}
		select {
		case <-ctx.Done():
			return user, ctx.Err()
		case <-time.After(wait):
		}
	}
}

// DeviceAccessToken forgets slow_down when a transient error ends its loop. Exchange makes one request at a time,
// so the longer interval stays with this code even across a rate limit or dropped connection.
// A response cut off mid-body is polled again too: oauth2 reports it as untyped text, so its message is matched.
func (b *Bot) pollLink(ctx context.Context, started *oauth2.DeviceAuthResponse) (*oauth2.Token, error) {
	ctx, cancel := context.WithDeadline(b.context(ctx), started.Expiry)
	defer cancel()
	interval := time.Duration(started.Interval) * time.Second
	if interval <= 0 {
		interval = 5 * time.Second
	}
	var retryAfter time.Duration
	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(max(interval, retryAfter)):
		}
		token, err := b.oauth.Exchange(ctx, "",
			oauth2.SetAuthURLParam("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
			oauth2.SetAuthURLParam("device_code", started.DeviceCode))
		if err == nil {
			return token, nil
		}

		retryAfter = 0
		refused, ok := errors.AsType[*oauth2.RetrieveError](err)
		if !ok {
			_, unanswered := errors.AsType[*url.Error](err)
			if !unanswered && !strings.HasPrefix(err.Error(), "oauth2: cannot fetch token") {
				return nil, err
			}
			if failure, ok := errors.AsType[net.Error](err); ok && failure.Timeout() {
				interval += 5 * time.Second
			}
			continue
		}
		status := refused.Response.StatusCode
		switch {
		case status == http.StatusServiceUnavailable:
			return nil, err
		case refused.ErrorCode == "slow_down":
			interval += 5 * time.Second
		case status == http.StatusTooManyRequests || status >= http.StatusInternalServerError:
			seconds, _ := strconv.ParseInt(refused.Response.Header.Get("Retry-After"), 10, 32)
			retryAfter = time.Duration(seconds) * time.Second
		case refused.ErrorCode != "authorization_pending":
			return nil, err
		}
	}
}

// Unlink revokes the user's connection at Tadoku and forgets it. It reports whether there was one.
func (b *Bot) Unlink(ctx context.Context, discordID string) (bool, error) {
	unlock, err := b.lock(ctx, discordID)
	if err != nil {
		return false, err
	}
	defer unlock()
	found, err := b.store.find(ctx, discordID)
	if errors.Is(err, ErrNotLinked) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	form := url.Values{"token": {found.token.RefreshToken}, "token_type_hint": {"refresh_token"}}
	request, err := http.NewRequestWithContext(ctx, "POST", b.revocation, strings.NewReader(form.Encode()))
	if err != nil {
		return false, err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.SetBasicAuth(url.QueryEscape(b.oauth.ClientID), url.QueryEscape(b.oauth.ClientSecret))
	if err := send(b.http, request, http.StatusOK, nil); err != nil {
		return false, fmt.Errorf("revoke: %w", err)
	}
	return true, b.store.remove(ctx, discordID)
}

// doLocked calls the API as the linked user, whose lock the caller holds. It refreshes an expired access token, and
// once more when the API answers 401, storing each new pair. A refresh Tadoku refuses means the connection ended, so
// it is forgotten. A refresh doesn't start once ctx has ended, and once started it runs to the end, up to 10 seconds,
// even if ctx ends: Tadoku spends the old refresh token as it answers, so losing the new one would end the connection.
func (b *Bot) doLocked(ctx context.Context, discordID, method, path string, body any, want int, into any) error {
	found, err := b.store.find(ctx, discordID)
	if err != nil {
		return err
	}
	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		refreshCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		token, err := b.oauth.TokenSource(b.context(refreshCtx), found.token).Token()
		cancel()
		var refused *oauth2.RetrieveError
		if errors.As(err, &refused) && refused.ErrorCode == "invalid_grant" {
			return errors.Join(ErrNotLinked, b.store.remove(ctx, discordID))
		}
		if err != nil {
			return err
		}
		if token.AccessToken != found.token.AccessToken {
			if err := b.store.save(ctx, discordID, found.user, token); err != nil {
				return err
			}
			found.token = token
		}
		err = b.call(ctx, token, method, path, body, want, into)
		var status statusError
		if attempt > 0 || !errors.As(err, &status) || status.code != http.StatusUnauthorized {
			return err
		}
		found.token.Expiry = time.Now().Add(-time.Minute)
	}
}

func (b *Bot) call(ctx context.Context, token *oauth2.Token, method, path string, body any, want int, into any) error {
	var payload bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&payload).Encode(body); err != nil {
			return err
		}
	}
	request, err := http.NewRequestWithContext(ctx, method, b.api+path, &payload)
	if err != nil {
		return err
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	token.SetAuthHeader(request)
	return send(b.http, request, want, into)
}

// statusError is an answer other than the one a call wanted.
type statusError struct {
	code       int
	retryAfter time.Duration
}

func (s statusError) Error() string { return fmt.Sprintf("Tadoku answered %d", s.code) }

func send(client *http.Client, request *http.Request, want int, into any) error {
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != want {
		seconds, _ := strconv.ParseInt(response.Header.Get("Retry-After"), 10, 32)
		return statusError{code: response.StatusCode, retryAfter: time.Duration(seconds) * time.Second}
	}
	if into == nil {
		return nil
	}
	return json.NewDecoder(response.Body).Decode(into)
}
