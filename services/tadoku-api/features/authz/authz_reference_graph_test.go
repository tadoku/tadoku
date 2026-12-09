package authz

import (
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

// graphPool is the small set of objects and users that generated relationships draw from, so that objects appear
// both as objects and as subjects and repeated draws collide.
type graphPool struct {
	users    []uuid.UUID
	contests []string
	groups   []string
	logs     []string
}

func newGraphPool() graphPool {
	pool := graphPool{
		contests: []string{"c0", "c1", "c2"},
		groups:   []string{"g0", "g1", "g2"},
		logs:     []string{"l0", "l1", "l2"},
	}
	for i := range 4 {
		pool.users = append(pool.users, uuid.MustParse(fmt.Sprintf("00000000-0000-4000-8000-%012d", i)))
	}
	return pool
}

func (p graphPool) objects() []permissions.Object {
	objects := []permissions.Object{sites.Object(siteRoot)}
	for _, id := range p.contests {
		objects = append(objects, contests.Object(id))
	}
	for _, id := range p.groups {
		objects = append(objects, groups.Object(id))
	}
	for _, id := range p.logs {
		objects = append(objects, logs.Object(id))
	}
	return objects
}

var (
	refSiteAdmins       = refSites.MustUserRelation("admins")
	refMemberUsers      = refGroups.MustUserRelation("members")
	refMemberGroups     = refGroups.MustSetRelation("members")
	refParents          = refGroups.MustObjectRelation("parent")
	refOwners           = refContests.MustUserRelation("owners")
	refModeratorUsers   = refContests.MustUserRelation("moderators")
	refModeratorMembers = refContests.MustSetRelationOf("moderators", permissions.SetOf("group", "members"))
	refModeratorPermits = refContests.MustSetRelationOf("moderators", permissions.SetOf("group", "member"))
	refSuspendedUsers   = refContests.MustUserRelation("suspended")
	refSuspendedGroups  = refContests.MustSetRelation("suspended")
	refVerifiedUsers    = refContests.MustUserRelation("verified")
	refLogOwners        = refLogs.MustUserRelation("owner")
	refLogContests      = refLogs.MustObjectRelation("contest")

	refSiteAdmin = refSites.MustPermit("admin")
	refModerate  = refContests.MustPermit("moderate")
	refLogEdit   = refLogs.MustPermit("edit")
	refLogHide   = refLogs.MustPermit("hide")
)

// refQuestion is one permit on one object of the reference model, for the checker and the reference evaluator.
type refQuestion struct {
	object permissions.Object
	permit string
	check  permissions.Check
}

func (q refQuestion) GoString() string {
	return fmt.Sprintf("%s:%s#%s", q.object.Type(), q.object.ID(), q.permit)
}

func refQuestions(pool graphPool) []refQuestion {
	var questions []refQuestion
	add := func(namespace permissions.Namespace, ids []string, permits ...string) {
		for _, id := range ids {
			for _, permit := range permits {
				questions = append(questions, refQuestion{
					object: namespace.Object(id),
					permit: permit,
					check:  namespace.MustPermit(permit).On(id),
				})
			}
		}
	}

	add(refSites, []string{siteRoot}, "admin")
	add(refGroups, pool.groups, "member")
	add(refContests, pool.contests, "edit", "moderate", "review")
	add(refLogs, pool.logs, "edit", "hide")
	return questions
}

func checkVerdict(allowed bool, err error) refVerdict {
	switch {
	case err != nil && strings.Contains(err.Error(), maxDepthError):
		return refFailed
	case err != nil:
		return -1
	case allowed:
		return refGranted
	default:
		return refDenied
	}
}

// row formats a relationship as storedRelationships reads it back.
func row(relationship permissions.Relationship) string {
	object := relationship.Object()
	subject := ""
	if user, ok := relationship.User(); ok {
		subject = permissions.UserSubjectType + ":" + user.String() + "#"
	}
	if target, ok := relationship.Target(); ok {
		subject = string(target.Type()) + ":" + target.ID() + "#"
	}
	if set, relation, ok := relationship.Set(); ok {
		subject = string(set.Type()) + ":" + set.ID() + "#" + relation
	}
	return string(object.Type()) + ":" + object.ID() + "#" + relationship.Relation() + "@" + subject
}

// rows returns the distinct rows of relationships, sorted as storedRelationships returns them.
func rows(relationships []permissions.Relationship) []string {
	formatted := make([]string, len(relationships))
	for i, relationship := range relationships {
		formatted[i] = row(relationship)
	}
	slices.Sort(formatted)
	return slices.Compact(formatted)
}

// rowDifference lists the rows missing from got and the extra rows in it.
func rowDifference(got, want []string) string {
	var missing, extra []string
	for _, row := range want {
		if !slices.Contains(got, row) {
			missing = append(missing, row)
		}
	}
	for _, row := range got {
		if !slices.Contains(want, row) {
			extra = append(extra, row)
		}
	}
	return fmt.Sprintf("missing %q, extra %q", missing, extra)
}
