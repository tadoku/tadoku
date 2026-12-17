---
title: Command-line example
description: A complete Go program that signs a user in to Tadoku with golang.org/x/oauth2, by a loopback redirect or the Tadoku code page, and calls the public API v1.
---

# Command-line example

Read this to see a whole sign-in in one small program you can copy.

`tadoku-me` signs you in and prints your display name. It uses
[golang.org/x/oauth2](https://pkg.go.dev/golang.org/x/oauth2) and nothing
else outside the Go standard library.

1. [Create an app](./index.md#1-create-the-app) with only `profile:read`,
   keep **Runs on users' devices**, add no redirect URLs, and copy its client
   ID.
2. Save the program below as `main.go` in an empty directory, then run:

   ```sh
   go mod init tadoku-me
   go get golang.org/x/oauth2
   TADOKU_CLIENT_ID=<your client ID> go run .
   ```

3. Open the printed link, sign in and choose Allow. With `-paste`, open the
   link on any device and paste the code the page shows.

Without `-paste`, the program waits on a random local port for the
[loopback redirect](./sign-in.md#loopback) and checks `state` and `iss`. With
`-paste`, it uses the [code page](./sign-in.md#code-page). Either way PKCE
binds the code to this run, and `config.Client` refreshes the access token
when it expires.

```go
// tadoku-me signs in to Tadoku and prints your display name.
//
//	TADOKU_CLIENT_ID=tdk_app_… go run .          # browser on this computer
//	TADOKU_CLIENT_ID=tdk_app_… go run . -paste   # any browser; paste the code back
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"

	"golang.org/x/oauth2"
)

const issuer = "https://account.tadoku.app"

func main() {
	paste := flag.Bool("paste", false, "show the code in the browser and paste it here")
	flag.Parse()
	ctx := context.Background()

	var metadata struct {
		AuthorizationEndpoint string `json:"authorization_endpoint"`
		TokenEndpoint         string `json:"token_endpoint"`
	}
	if err := getJSON(http.DefaultClient, issuer+"/.well-known/oauth-authorization-server", &metadata); err != nil {
		log.Fatal(err)
	}
	config := &oauth2.Config{
		ClientID: os.Getenv("TADOKU_CLIENT_ID"),
		Endpoint: oauth2.Endpoint{
			AuthURL:   metadata.AuthorizationEndpoint,
			TokenURL:  metadata.TokenEndpoint,
			AuthStyle: oauth2.AuthStyleInParams, // an app without a client secret sends only client_id
		},
		Scopes: []string{"profile:read"},
	}

	var code string
	var err error
	verifier := oauth2.GenerateVerifier()
	if *paste {
		code, err = pasteCode(config, verifier)
	} else {
		code, err = loopbackCode(config, verifier)
	}
	if err != nil {
		log.Fatal(err)
	}
	token, err := config.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		log.Fatal(err)
	}
	// Save token.RefreshToken somewhere only this user can read, and build the client from it next time.

	var me struct {
		DisplayName string `json:"display_name"`
	}
	if err := getJSON(config.Client(ctx, token), "https://tadoku.app/api/v1/me", &me); err != nil {
		log.Fatal(err)
	}
	fmt.Println("Signed in as", me.DisplayName)
}

// loopbackCode receives the code on a local port, which an app without a client secret may use without registering it.
func loopbackCode(config *oauth2.Config, verifier string) (string, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	defer listener.Close()
	config.RedirectURL = fmt.Sprintf("http://%s/callback", listener.Addr())
	state := oauth2.GenerateVerifier()
	fmt.Println("Open this link to sign in:\n" + config.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier)))

	result := make(chan callback, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		var got callback
		switch {
		case query.Get("state") != state || query.Get("iss") != issuer:
			got.err = errors.New("the sign-in didn't come from this app's request")
		case query.Get("error") != "":
			got.err = fmt.Errorf("sign-in failed: %s", query.Get("error"))
		default:
			got.code = query.Get("code")
		}
		select {
		case result <- got:
		default:
		}
		fmt.Fprintln(w, "You can close this tab.")
	})
	go http.Serve(listener, mux)
	got := <-result
	return got.code, got.err
}

type callback struct {
	code string
	err  error
}

// pasteCode sends the code to the Tadoku code page, where the user copies it, so the browser can be on any device.
func pasteCode(config *oauth2.Config, verifier string) (string, error) {
	config.RedirectURL = issuer + "/oauth/code"
	fmt.Println("Open this link on any device:\n" + config.AuthCodeURL(oauth2.GenerateVerifier(),
		oauth2.S256ChallengeOption(verifier)))
	fmt.Print("Paste the code: ")
	input := bufio.NewScanner(os.Stdin)
	if !input.Scan() {
		return "", errors.Join(errors.New("no code pasted"), input.Err())
	}
	return strings.TrimSpace(input.Text()), nil
}

func getJSON(client *http.Client, address string, into any) error {
	response, err := client.Get(address)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("GET %s: %s", address, response.Status)
	}
	return json.NewDecoder(response.Body).Decode(into)
}
```

A real tool saves the refresh token, as the comment in `main` says, so the
user signs in once. See [Tokens, errors and limits](./tokens.md).
