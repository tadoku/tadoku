package contests

import "github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"

var Permissions = permissions.MustDefine(
	"contest",
	permissions.Relations{
		"owners": {permissions.Users},
	},
	permissions.Permits{
		"moderate": permissions.AnyOf(
			permissions.Related("owners"),
			permissions.PermitOn("app", "root", "admin"),
		),
	},
)

var ownersRelation = Permissions.MustUserRelation("owners")

func (c Contest) CreationRelationships() []permissions.Relationship {
	if c.Official {
		return nil
	}
	return []permissions.Relationship{ownersRelation.On(c.ID.String(), c.OwnerUserID)}
}
