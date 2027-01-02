package api

import (
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/features/announcements"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz/tokens"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contestevents"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/features/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/posts"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type Application struct {
	tokens           *tokens.Service
	deployment       tenant.Deployment
	email            *email.Service
	jobqueue         *jobqueue.Service
	announcements    *announcements.Service
	audit            *audit.Service
	authorization    *authz.Service
	contests         *contests.Service
	contestEvents    *contestevents.Service
	leaderboard      *leaderboard.Service
	languages        *languages.Service
	logs             *logs.Service
	oauth            *oauth.Service
	pages            *pages.Service
	posts            *posts.Service
	profile          *profile.Service
	avatars          *profile.Avatars
	scoring          *scoring.Service
	featureFlags     *featureflags.Evaluator
	db               *pgxpool.Pool
	identity         *identity.Service
	identityDeletion *identity.Deletion
	permissions      *permissions.Checker
	relationships    *permissions.Relationships
	roles            *authz.Roles
}

type Dependencies struct {
	Tokens           *tokens.Service
	Deployment       tenant.Deployment
	Email            *email.Service
	JobQueue         *jobqueue.Service
	Announcements    *announcements.Service
	Audit            *audit.Service
	Authorization    *authz.Service
	Contests         *contests.Service
	ContestEvents    *contestevents.Service
	Leaderboard      *leaderboard.Service
	Languages        *languages.Service
	Logs             *logs.Service
	OAuth            *oauth.Service
	Pages            *pages.Service
	Posts            *posts.Service
	Profile          *profile.Service
	Avatars          *profile.Avatars
	Scoring          *scoring.Service
	FeatureFlags     *featureflags.Evaluator
	DB               *pgxpool.Pool
	Identity         *identity.Service
	IdentityDeletion *identity.Deletion
	Permissions      *permissions.Checker
	Relationships    *permissions.Relationships
	Roles            *authz.Roles
}

func New(deps Dependencies) *Application {
	return &Application{
		tokens:           deps.Tokens,
		deployment:       deps.Deployment,
		email:            deps.Email,
		jobqueue:         deps.JobQueue,
		announcements:    deps.Announcements,
		audit:            deps.Audit,
		authorization:    deps.Authorization,
		contests:         deps.Contests,
		contestEvents:    deps.ContestEvents,
		leaderboard:      deps.Leaderboard,
		languages:        deps.Languages,
		logs:             deps.Logs,
		oauth:            deps.OAuth,
		pages:            deps.Pages,
		posts:            deps.Posts,
		profile:          deps.Profile,
		avatars:          deps.Avatars,
		scoring:          deps.Scoring,
		featureFlags:     deps.FeatureFlags,
		db:               deps.DB,
		identity:         deps.Identity,
		identityDeletion: deps.IdentityDeletion,
		permissions:      deps.Permissions,
		relationships:    deps.Relationships,
		roles:            deps.Roles,
	}
}
