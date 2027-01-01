package e2e_test

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	callbackopenapi "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/callback"
)

type accessLevel int

const (
	accessPublic accessLevel = iota
	accessAuthenticated
	accessAdmin
	accessCallback
)

var operationAccess = map[string]accessLevel{
	"IdentityRegistrationCreate":                 accessPublic,
	"IdentityLoginCreate":                        accessPublic,
	"IdentityLogout":                             accessPublic,
	"IdentitySessionGet":                         accessPublic,
	"IdentityRecoveryCreate":                     accessPublic,
	"IdentityRecoveryConsume":                    accessPublic,
	"IdentityProfileUpdate":                      accessPublic,
	"IdentityPasswordUpdate":                     accessPublic,
	"IdentityAccountDelete":                      accessPublic,
	"IdentityOAuthAppList":                       accessPublic,
	"IdentityOAuthAppCreate":                     accessPublic,
	"IdentityOAuthAppFind":                       accessPublic,
	"IdentityOAuthAppUpdate":                     accessPublic,
	"IdentityOAuthAppDelete":                     accessPublic,
	"IdentityOAuthAppSecretRegenerate":           accessPublic,
	"IdentityOAuthConnectionList":                accessPublic,
	"IdentityOAuthConnectionAllowLogAttribution": accessPublic,
	"IdentityOAuthConnectionDelete":              accessPublic,
	"IdentityOAuthAuthorizationFind":             accessPublic,
	"IdentityOAuthAuthorizationDecide":           accessPublic,
	"IdentityOAuthDeviceFind":                    accessPublic,
	"IdentityOAuthDeviceDecide":                  accessPublic,
	"EmailList":                                  accessAdmin,
	"EmailGet":                                   accessAdmin,
	"IdentityProxySessionCheck":                  accessCallback,
	"OauthProxyTokenCheck":                       accessCallback,

	"ImmersionLogFindByID":       accessPublic,
	"ImmersionProfileListLogs":   accessPublic,
	"ImmersionContestListLogs":   accessPublic,
	"ImmersionContestListEvents": accessPublic,
	"ImmersionContestFindLog":    accessPublic,

	"ImmersionContestProfileFetchScores":     accessPublic,
	"ImmersionContestProfileFetchActivity":   accessPublic,
	"ImmersionContestProfileFetchSummary":    accessPublic,
	"ImmersionContestFetchLeaderboard":       accessPublic,
	"ImmersionContestFetchLeaderboardEntry":  accessPublic,
	"ImmersionFetchLeaderboardForYear":       accessPublic,
	"ImmersionFetchLeaderboardGlobal":        accessPublic,
	"ImmersionContestFetchLeaderboardFacets": accessPublic,
	"ImmersionFetchLeaderboardFacetsForYear": accessPublic,
	"ImmersionFetchLeaderboardFacetsGlobal":  accessPublic,

	"ImmersionAppFindByID":                        accessPublic,
	"ImmersionProfileFindByUserID":                accessPublic,
	"ImmersionProfileFetchSummary":                accessPublic,
	"ImmersionProfileAvatarByUserID":              accessPublic,
	"ImmersionProfileAvatarRefresh":               accessAuthenticated,
	"ImmersionProfileYearlyActivityByUserID":      accessPublic,
	"ImmersionProfileYearlyScoresByUserID":        accessPublic,
	"ImmersionProfileYearlyActivitySplitByUserID": accessPublic,

	"AuthzProxyProxyAdminCheck": accessCallback,
	"AuthzRoleGet":              accessPublic,
	"AuthzRoleUpdate":           accessAdmin,

	"ContentAnnouncementCreate":     accessAdmin,
	"ContentAnnouncementDelete":     accessAdmin,
	"ContentAnnouncementFindByID":   accessAdmin,
	"ContentAnnouncementList":       accessAdmin,
	"ContentAnnouncementListActive": accessPublic,
	"ContentAnnouncementUpdate":     accessAdmin,
	"ContentPageCreate":             accessAdmin,
	"ContentPageDelete":             accessAdmin,
	"ContentPageFindByID":           accessAdmin,
	"ContentPageFindBySlug":         accessPublic,
	"ContentPageList":               accessAdmin,
	"ContentPageNamespaceList":      accessAdmin,
	"ContentPageUpdate":             accessAdmin,
	"ContentPageVersionGet":         accessAdmin,
	"ContentPageVersionList":        accessAdmin,
	"ContentPostCreate":             accessAdmin,
	"ContentPostDelete":             accessAdmin,
	"ContentPostFindByID":           accessAdmin,
	"ContentPostFindBySlug":         accessPublic,
	"ContentPostList":               accessPublic,
	"ContentPostNamespaceList":      accessAdmin,
	"ContentPostUpdate":             accessAdmin,
	"ContentPostVersionGet":         accessAdmin,
	"ContentPostVersionList":        accessAdmin,

	"ImmersionContestCreate":                   accessAuthenticated,
	"ImmersionContestCreatePermissionCheck":    accessAuthenticated,
	"ImmersionContestList":                     accessPublic,
	"ModerationContestList":                    accessAuthenticated,
	"ModerationParticipantList":                accessAuthenticated,
	"ModerationParticipantLogs":                accessAuthenticated,
	"ModerationRegistrationPreview":            accessAuthenticated,
	"ModerationRegistrationUpdate":             accessAuthenticated,
	"ModerationOriginalLog":                    accessAuthenticated,
	"ModerationScorePreview":                   accessAuthenticated,
	"ModerationLogCorrection":                  accessAuthenticated,
	"ModerationContestAudit":                   accessAuthenticated,
	"ImmersionContestFindByID":                 accessPublic,
	"ImmersionContestFindOngoingRegistrations": accessAuthenticated,
	"ImmersionContestFindRegistration":         accessAuthenticated,
	"ImmersionContestListRegistrations":        accessAuthenticated,
	"ImmersionContestFindLatestOfficial":       accessPublic,
	"ImmersionContestFetchSummary":             accessPublic,
	"ImmersionContestGetConfigurations":        accessPublic,
	"ImmersionContestRegistrationUpsert":       accessAuthenticated,

	"ImmersionProfileYearlyContestRegistrationsByUserID": accessPublic,
	"ImmersionLogGetConfigurations":                      accessAuthenticated,
	"ImmersionLogExport":                                 accessAuthenticated,
	"ImmersionLogTagSuggestions":                         accessAuthenticated,
	"ImmersionLogCreate":                                 accessAuthenticated,
	"ImmersionLogUpdate":                                 accessAuthenticated,
	"ImmersionLogContestRegistrationUpdate":              accessAuthenticated,
	"ImmersionLogDeleteByID":                             accessAuthenticated,
	"ImmersionContestModerationDetachLog":                accessAuthenticated,
	"ImmersionScorePreview":                              accessAuthenticated,
	"ImmersionScoringRuleSetListPlatform":                accessAuthenticated,
	"ImmersionScoringRuleSetListContest":                 accessAuthenticated,
	"ImmersionScoringRuleSetCreatePlatform":              accessAdmin,
	"ImmersionScoringRuleSetCreateContest":               accessAuthenticated,
	"ImmersionScoringRuleSetPublish":                     accessAuthenticated,
	"ImmersionScoringRuleSetActivate":                    accessAuthenticated,

	"ImmersionLanguageList":         accessAdmin,
	"ImmersionLanguageCreate":       accessAdmin,
	"ImmersionLanguageUpdate":       accessAdmin,
	"ImmersionFeatureFlagDecisions": accessPublic,

	"ProfileAccountDeletionCreate":     accessAdmin,
	"ProfileUserDisplayNameUpdate":     accessAdmin,
	"ProfileUserAuditEventsList":       accessAdmin,
	"ProfileUserContestsOrganizing":    accessAdmin,
	"ProfileOAuthAppList":              accessAdmin,
	"ProfileOAuthAppFind":              accessAdmin,
	"ProfileOAuthAppModerate":          accessAdmin,
	"ProfileUserContestsParticipating": accessAdmin,
	"ProfileUserFindByID":              accessAdmin,
	"ProfileUserSignInsList":           accessAdmin,
	"ProfileUsersList":                 accessAdmin,
}

var operationFixtures = map[string]string{
	"EmailList":                 "EmailList",
	"EmailGet":                  "EmailGet",
	"IdentityProxySessionCheck": "IdentityProxySessionCheck",
	"OauthProxyTokenCheck":      "OauthProxyTokenCheck",
	"AuthzProxyProxyAdminCheck": "AuthzProxyProxyAdminCheck",
	"AuthzRoleUpdate":           "AuthzRoleUpdate",

	"ContentAnnouncementCreate":   "CreateAnnouncement",
	"ContentAnnouncementDelete":   "DeleteAnnouncement",
	"ContentAnnouncementFindByID": "FindAnnouncementByID",
	"ContentAnnouncementList":     "ListAnnouncements",
	"ContentAnnouncementUpdate":   "UpdateAnnouncement",
	"ContentPageCreate":           "CreatePage",
	"ContentPageDelete":           "DeletePage",
	"ContentPageList":             "ListPages",
	"ContentPageNamespaceList":    "ListPageNamespaces",
	"ContentPageFindByID":         "FindPageByID",
	"ContentPageUpdate":           "UpdatePage",
	"ContentPageVersionGet":       "GetPageVersion",
	"ContentPageVersionList":      "ListPageVersions",
	"ContentPostCreate":           "CreatePost",
	"ContentPostDelete":           "DeletePost",
	"ContentPostNamespaceList":    "ListPostNamespaces",
	"ContentPostFindByID":         "FindPostByID",
	"ContentPostUpdate":           "UpdatePost",
	"ContentPostVersionGet":       "GetPostVersion",
	"ContentPostVersionList":      "ListPostVersions",

	"ImmersionContestCreate":                   "CreateContest",
	"ModerationContestList":                    "ModerationContestList",
	"ModerationParticipantList":                "ModerationParticipantList",
	"ModerationParticipantLogs":                "ModerationParticipantLogs",
	"ModerationRegistrationPreview":            "ModerationRegistrationPreview",
	"ModerationRegistrationUpdate":             "ModerationRegistrationUpdate",
	"ModerationOriginalLog":                    "ModerationOriginalLog",
	"ModerationScorePreview":                   "ModerationScorePreview",
	"ModerationLogCorrection":                  "ModerationLogCorrection",
	"ModerationContestAudit":                   "ModerationContestAudit",
	"ImmersionContestCreatePermissionCheck":    "ContestCreatePermissionCheck",
	"ImmersionContestFindOngoingRegistrations": "FindOngoingContestRegistrations",
	"ImmersionContestFindRegistration":         "FindContestRegistration",
	"ImmersionContestListRegistrations":        "ListMyContestRegistrations",
	"ImmersionContestRegistrationUpsert":       "UpsertContestRegistration",

	"ImmersionLogGetConfigurations":         "ImmersionLogGetConfigurations",
	"ImmersionLogExport":                    "ImmersionLogExport",
	"ImmersionLogTagSuggestions":            "ImmersionLogTagSuggestions",
	"ImmersionLogCreate":                    "ImmersionLogCreate",
	"ImmersionLogUpdate":                    "ImmersionLogUpdate",
	"ImmersionLogContestRegistrationUpdate": "ImmersionLogContestRegistrationUpdate",
	"ImmersionLogDeleteByID":                "ImmersionLogDeleteByID",
	"ImmersionContestModerationDetachLog":   "ImmersionContestModerationDetachLog",
	"ImmersionScorePreview":                 "ImmersionScorePreview",
	"ImmersionScoringRuleSetListPlatform":   "ImmersionScoringRuleSetListPlatform",
	"ImmersionScoringRuleSetListContest":    "ImmersionScoringRuleSetListContest",
	"ImmersionScoringRuleSetCreatePlatform": "ImmersionScoringRuleSetCreatePlatform",
	"ImmersionScoringRuleSetCreateContest":  "ImmersionScoringRuleSetCreateContest",
	"ImmersionScoringRuleSetPublish":        "ImmersionScoringRuleSetPublish",
	"ImmersionScoringRuleSetActivate":       "ImmersionScoringRuleSetActivate",

	"ImmersionLanguageList":   "ListLanguages",
	"ImmersionLanguageCreate": "CreateLanguage",
	"ImmersionLanguageUpdate": "UpdateLanguage",

	"ImmersionProfileAvatarRefresh": "ImmersionProfileAvatarRefresh",

	"ProfileAccountDeletionCreate":     "ProfileAccountDeletionCreate",
	"ProfileUserDisplayNameUpdate":     "ProfileUserDisplayNameUpdate",
	"ProfileUserAuditEventsList":       "ProfileUserAuditEventsList",
	"ProfileUserContestsOrganizing":    "ProfileUserContestsOrganizing",
	"ProfileOAuthAppList":              "ProfileOAuthAppList",
	"ProfileOAuthAppFind":              "ProfileOAuthAppFind",
	"ProfileOAuthAppModerate":          "ProfileOAuthAppModerate",
	"ProfileUserContestsParticipating": "ProfileUserContestsParticipating",
	"ProfileUserFindByID":              "ProfileUserFindByID",
	"ProfileUserSignInsList":           "ProfileUserSignInsList",
	"ProfileUsersList":                 "ProfileUsersList",
}

func TestOperationAccessLevels(t *testing.T) {
	servers := []reflect.Type{
		reflect.TypeOf((*openapi.StrictServerInterface)(nil)).Elem(),
		reflect.TypeOf((*callbackopenapi.StrictServerInterface)(nil)).Elem(),
	}
	methods := make(map[string]bool)

	for _, server := range servers {
		for i := 0; i < server.NumMethod(); i++ {
			operation := server.Method(i).Name
			if methods[operation] {
				t.Errorf("operation %q is generated by multiple servers", operation)
				continue
			}
			methods[operation] = true

			level, ok := operationAccess[operation]
			if !ok {
				t.Errorf("operation %q has no declared access level", operation)
				continue
			}

			switch level {
			case accessPublic:
			case accessAuthenticated:
				requireAccessFixture(t, operation, "401_guest")
			case accessAdmin:
				requireAccessFixture(t, operation, "401_")
				requireAccessFixture(t, operation, "403_")
			case accessCallback:
				requireAccessFixture(t, operation, "401_")
			default:
				t.Errorf("operation %q has unknown access level %d", operation, level)
			}
		}
	}

	for operation := range operationAccess {
		if !methods[operation] {
			t.Errorf("declared operation %q is not on a generated strict server interface", operation)
		}
	}
}

func requireAccessFixture(t *testing.T, operation string, prefix string) {
	t.Helper()

	fixtureOperation, ok := operationFixtures[operation]
	if !ok {
		t.Errorf("protected operation %q has no fixture directory mapping", operation)
		return
	}

	directory := filepath.Join("testdata", fixtureOperation)
	entries, err := os.ReadDir(directory)
	if err != nil {
		t.Errorf("read fixtures for operation %q: %v", operation, err)
		return
	}

	for _, entry := range entries {
		if entry.IsDir() && strings.HasPrefix(entry.Name(), prefix) {
			return
		}
	}

	t.Errorf("operation %q requires a %s* fixture directory under %s", operation, prefix, directory)
}
