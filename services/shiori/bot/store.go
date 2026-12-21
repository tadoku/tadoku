package bot

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"
)

// Store keeps one Tadoku connection per Discord user: the Tadoku user and their tokens, encrypted with AES-GCM.
type Store struct {
	pool *pgxpool.Pool
	aead cipher.AEAD
}

// OpenStore creates the links table if it is missing, with the columns that remember the last saved log. key is the
// 32-byte token-encryption key.
func OpenStore(ctx context.Context, pool *pgxpool.Pool, key []byte) (*Store, error) {
	if len(key) != 32 {
		return nil, errors.New("token key: want 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	_, err = pool.Exec(ctx, `create table if not exists links (
		discord_user_id text primary key,
		tadoku_user_id text not null,
		display_name text not null,
		access_token bytea not null,
		refresh_token bytea not null,
		expires_at timestamptz not null,
		linked_at timestamptz not null default now()
		)`)
	if err != nil {
		return nil, fmt.Errorf("create links: %w", err)
	}
	_, err = pool.Exec(ctx, `alter table links
		add column if not exists last_language text,
		add column if not exists last_activity integer,
		add column if not exists last_unit text`)
	if err != nil {
		return nil, fmt.Errorf("add last log to links: %w", err)
	}
	return &Store{pool: pool, aead: aead}, nil
}

type link struct {
	user  User
	token *oauth2.Token
}

// seal encrypts a token bound to its column and Discord user, so a sealed token opens only where it was stored.
func (s *Store) seal(plain, column, discordID string) []byte {
	nonce := make([]byte, s.aead.NonceSize())
	rand.Read(nonce)
	return s.aead.Seal(nonce, nonce, []byte(plain), []byte(column+":"+discordID))
}

func (s *Store) open(sealed []byte, column, discordID string) (string, error) {
	size := s.aead.NonceSize()
	if len(sealed) < size {
		return "", errors.New("stored token too short")
	}
	plain, err := s.aead.Open(nil, sealed[:size], sealed[size:], []byte(column+":"+discordID))
	return string(plain), err
}

// save stores the user's tokens. It finishes even if ctx ends, as during shutdown: Tadoku has already rotated the
// refresh token, so losing the new one would end the connection. Linking another Tadoku account forgets the last log.
func (s *Store) save(ctx context.Context, discordID string, user User, token *oauth2.Token) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_, err := s.pool.Exec(ctx, `insert into links (discord_user_id, tadoku_user_id, display_name, access_token,
			refresh_token, expires_at)
		values ($1, $2, $3, $4, $5, $6)
		on conflict (discord_user_id) do update
		set tadoku_user_id = excluded.tadoku_user_id,
			display_name = excluded.display_name,
			access_token = excluded.access_token,
			refresh_token = excluded.refresh_token,
			expires_at = excluded.expires_at,
			last_language = case
				when links.tadoku_user_id = excluded.tadoku_user_id then links.last_language
			end,
			last_activity = case
				when links.tadoku_user_id = excluded.tadoku_user_id then links.last_activity
			end,
			last_unit = case
				when links.tadoku_user_id = excluded.tadoku_user_id then links.last_unit
			end`,
		discordID, user.ID, user.DisplayName, s.seal(token.AccessToken, "access", discordID),
		s.seal(token.RefreshToken, "refresh", discordID), token.Expiry)
	return err
}

// find returns the user's connection, or ErrNotLinked.
func (s *Store) find(ctx context.Context, discordID string) (link, error) {
	var found link
	var access, refresh []byte
	var expiry time.Time
	err := s.pool.QueryRow(ctx, `select tadoku_user_id, display_name, access_token, refresh_token, expires_at
		from links
		where discord_user_id = $1`, discordID).
		Scan(&found.user.ID, &found.user.DisplayName, &access, &refresh, &expiry)
	if errors.Is(err, pgx.ErrNoRows) {
		return link{}, ErrNotLinked
	}
	if err != nil {
		return link{}, err
	}
	found.token = &oauth2.Token{TokenType: "Bearer", Expiry: expiry}
	if found.token.AccessToken, err = s.open(access, "access", discordID); err != nil {
		return link{}, fmt.Errorf("open access token: %w", err)
	}
	if found.token.RefreshToken, err = s.open(refresh, "refresh", discordID); err != nil {
		return link{}, fmt.Errorf("open refresh token: %w", err)
	}
	return found, nil
}

// remember keeps a saved log's language, activity and unit. A log without a unit keeps the last one while the
// activity stays the same, so a timed log doesn't lose it.
func (s *Store) remember(ctx context.Context, discordID string, entry LogInput) error {
	_, err := s.pool.Exec(ctx, `update links
		set last_unit = case
				when $4 <> '' then $4
				when last_activity = $3 then last_unit
			end,
			last_language = $2,
			last_activity = $3
		where discord_user_id = $1`, discordID, entry.LanguageCode, entry.ActivityID, entry.UnitKey)
	return err
}

// last returns the language, activity and unit remember kept, or none.
func (s *Store) last(ctx context.Context, discordID string) (LogInput, error) {
	var last LogInput
	err := s.pool.QueryRow(ctx, `select coalesce(last_language, ''), coalesce(last_activity, 0), coalesce(last_unit, '')
		from links
		where discord_user_id = $1`, discordID).Scan(&last.LanguageCode, &last.ActivityID, &last.UnitKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return LogInput{}, ErrNotLinked
	}
	return last, err
}

func (s *Store) remove(ctx context.Context, discordID string) error {
	_, err := s.pool.Exec(ctx, "delete from links where discord_user_id = $1", discordID)
	return err
}
