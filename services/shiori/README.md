# Shiori

Shiori (栞, a bookmark) is Tadoku's Discord bot and the example app in the
[developer guide](../../docs/docs/apps/device.md). It is an ordinary Tadoku app
with a client secret: it signs users in with the device grant and calls only
the OAuth endpoints and `/api/v1`, through `golang.org/x/oauth2`.

| Command | What it does | Scope |
| --- | --- | --- |
| `/link` | Replies privately with the sign-in link and code, then names the linked Tadoku account | `profile:read` |
| `/log` | Adds a log: language, activity, amount and unit or minutes, and a description. Without options it opens a dialog with choices for the language, activity and unit, preselecting the last saved log's. A missing language, activity or unit comes from the user's last saved log, so `/log amount:30` repeats it. The reply links to the log with a **Log again** button; a log Shiori or Tadoku rejects gets the problem and a **Fix** button. Both open the dialog filled with the log. The dialog lists 25 languages, the selected one and then the most logged; `/log language:` reaches every language | `logs:write` |
| `/unlink` | Revokes the user's connection at Tadoku and deletes their tokens | none |

`main.go` opens the Discord session. `commands/` handles interactions and
registers commands. `bot/` calls Tadoku. Shiori stores one row
per Discord user in its own Postgres database, with both tokens encrypted and
the last saved log's language, activity and unit; `/unlink` deletes the row. The
logs behind Fix and Log again buttons stay in memory, so after a restart those
buttons ask for `/log` again. The log options, the same for everyone, are kept
in memory for 10 minutes. It needs no public route: every connection is
outbound.
`services/tadoku-api/e2e/shiori_test.go` runs `bot/` against the API.

## Icon

`assets/shiori.svg` is the source; `assets/shiori.png` is a 1024 px render of it for
the Discord application and bot avatar.

## Deployment

Every setting is required; the repository provides no defaults. Deployment
values belong in the private GitOps repository.

| Variable | Value |
| --- | --- |
| `DISCORD_BOT_TOKEN` | The Discord application's bot token |
| `TADOKU_ISSUER` | The account origin, which serves the metadata document |
| `TADOKU_API` | The public API v1 base URL. Log links use its origin, where the web app serves log pages |
| `TADOKU_CLIENT_ID`, `TADOKU_CLIENT_SECRET` | Shiori's app in Your apps: a server app with `profile:read` and `logs:write` |
| `SHIORI_TOKEN_KEY` | 32 random bytes, base64, that encrypt stored tokens |
| `DATABASE_URL` | Shiori's own Postgres database; it creates its table on start |

Run one replica: two would both answer each command.
