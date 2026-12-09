package authz

import (
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"pgregory.net/rapid"
)

// referenceRelationship generates relationships of the reference model. Group-to-group edges are rarer than the
// others, so most graphs stay within the depth limit and some do not.
func (p graphPool) referenceRelationship() *rapid.Generator[permissions.Relationship] {
	user, contest := rapid.SampledFrom(p.users), rapid.SampledFrom(p.contests)
	group, log := rapid.SampledFrom(p.groups), rapid.SampledFrom(p.logs)
	return rapid.Custom(func(t *rapid.T) permissions.Relationship {
		switch rapid.IntRange(0, 13).Draw(t, "kind") {
		case 0:
			return refSiteAdmins.On(siteRoot, user.Draw(t, "user"))
		case 1:
			return refMemberUsers.On(group.Draw(t, "group"), user.Draw(t, "user"))
		case 2:
			return refMemberGroups.On(group.Draw(t, "group"), group.Draw(t, "subgroup"))
		case 3:
			return refParents.On(group.Draw(t, "group"), group.Draw(t, "parent"))
		case 4:
			return refOwners.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 5:
			return refModeratorUsers.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 6:
			return refModeratorMembers.On(contest.Draw(t, "contest"), group.Draw(t, "group"))
		case 7:
			return refModeratorPermits.On(contest.Draw(t, "contest"), group.Draw(t, "group"))
		case 8:
			return refSuspendedUsers.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 9:
			return refSuspendedGroups.On(contest.Draw(t, "contest"), group.Draw(t, "group"))
		case 10:
			return refVerifiedUsers.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 11, 12:
			return refLogContests.On(log.Draw(t, "log"), contest.Draw(t, "contest"))
		default:
			return refLogOwners.On(log.Draw(t, "log"), user.Draw(t, "user"))
		}
	})
}

// relationship generates relationships of the test model, of every subject kind.
func (p graphPool) relationship() *rapid.Generator[permissions.Relationship] {
	user, contest := rapid.SampledFrom(p.users), rapid.SampledFrom(p.contests)
	group, log := rapid.SampledFrom(p.groups), rapid.SampledFrom(p.logs)
	return rapid.Custom(func(t *rapid.T) permissions.Relationship {
		switch rapid.IntRange(0, 7).Draw(t, "kind") {
		case 0:
			return siteAdmins.On(siteRoot, user.Draw(t, "user"))
		case 1:
			return siteBans.On(siteRoot, user.Draw(t, "user"))
		case 2:
			return ownersRelation.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 3:
			return moderatorUsers.On(contest.Draw(t, "contest"), user.Draw(t, "user"))
		case 4:
			return moderatorGroups.On(contest.Draw(t, "contest"), group.Draw(t, "group"))
		case 5:
			return memberUsers.On(group.Draw(t, "group"), user.Draw(t, "user"))
		case 6:
			return memberGroups.On(group.Draw(t, "group"), group.Draw(t, "subgroup"))
		default:
			return contestsRelation.On(log.Draw(t, "log"), contest.Draw(t, "contest"))
		}
	})
}

// invalidRelationships are built with handles but fail validation against testModel.
func (p graphPool) invalidRelationships() []permissions.Relationship {
	return []permissions.Relationship{
		ownersRelation.On("", p.users[0]),
		memberGroups.On(p.groups[0], ""),
		refParents.On(p.groups[0], p.groups[1]),
	}
}

// batch prints as its rows, in order, in rapid's counterexamples.
type batch []permissions.Relationship

func (b batch) GoString() string {
	formatted := make([]string, len(b))
	for i, relationship := range b {
		formatted[i] = row(relationship)
	}
	return "[" + strings.Join(formatted, " ") + "]"
}

func batchOf(relationship *rapid.Generator[permissions.Relationship], maxLen int) *rapid.Generator[batch] {
	return rapid.Map(rapid.SliceOfN(relationship, 0, maxLen), func(relationships []permissions.Relationship) batch {
		return relationships
	})
}

// writes generates Grant and Revoke batches, some with one invalid relationship at any position.
func (p graphPool) writes() *rapid.Generator[batch] {
	valid, invalid := batchOf(p.relationship(), 8), rapid.SampledFrom(p.invalidRelationships())
	return rapid.Custom(func(t *rapid.T) batch {
		relationships := valid.Draw(t, "valid")
		if rapid.IntRange(0, 3).Draw(t, "invalid") == 3 {
			at := rapid.IntRange(0, len(relationships)).Draw(t, "at")
			relationships = slices.Insert(relationships, at, invalid.Draw(t, "relationship"))
		}
		return relationships
	})
}

var testNamespaces = []permissions.Namespace{sites, groups, contests, logs}

// testRelation names a relation handle of testModel, for Read filters.
type testRelation struct {
	handle     permissions.Relation
	objectType permissions.ObjectType
	name       string
}

var testRelations = []testRelation{
	{siteAdmins, siteType, "admins"},
	{siteBans, siteType, "banned"},
	{ownersRelation, contestType, "owners"},
	{moderatorUsers, contestType, "moderators"},
	{moderatorGroups, contestType, "moderators"},
	{memberUsers, groupType, "members"},
	{memberGroups, groupType, "members"},
	{contestsRelation, logType, "contests"},
}

// read is a valid Read filter and the relationships it selects.
type read struct {
	filter  permissions.Filter
	selects func(permissions.Relationship) bool
	name    string
}

func (r read) GoString() string { return r.name }

// reads generates filters on a pool object or for a pool user, some narrowed to a namespace, a relation or both.
func (p graphPool) reads() *rapid.Generator[read] {
	objects, users := rapid.SampledFrom(p.objects()), rapid.SampledFrom(p.users)
	return rapid.Custom(func(t *rapid.T) read {
		var r read
		var objectType permissions.ObjectType
		if rapid.Bool().Draw(t, "for a user") {
			user := users.Draw(t, "user")
			r = read{
				filter:  permissions.ForUser(user),
				selects: storesUser(user),
				name:    fmt.Sprintf("ForUser(%s)", user),
			}
			if rapid.Bool().Draw(t, "in a namespace") {
				namespace := rapid.SampledFrom(testNamespaces).Draw(t, "namespace")
				objectType = namespace.Object(siteRoot).Type()
				r.filter, r.name = r.filter.In(namespace), fmt.Sprintf("%s.In(%s)", r.name, objectType)
			}
		} else {
			object := objects.Draw(t, "object")
			objectType = object.Type()
			r = read{
				filter:  permissions.OnObject(object),
				selects: func(x permissions.Relationship) bool { return x.Object() == object },
				name:    fmt.Sprintf("OnObject(%s:%s)", objectType, object.ID()),
			}
		}

		relations := testRelations
		if objectType != "" {
			relations = slices.DeleteFunc(slices.Clone(relations), func(relation testRelation) bool {
				return relation.objectType != objectType
			})
		}
		var relation testRelation
		if rapid.Bool().Draw(t, "one relation") {
			relation = rapid.SampledFrom(relations).Draw(t, "relation")
			r.filter, r.name = r.filter.Relation(relation.handle), fmt.Sprintf("%s.Relation(%s)", r.name, relation.name)
		}

		anchored := r.selects
		r.selects = func(x permissions.Relationship) bool {
			return anchored(x) &&
				(objectType == "" || x.Object().Type() == objectType) &&
				(relation.name == "" || x.Object().Type() == relation.objectType && x.Relation() == relation.name)
		}
		return r
	})
}

func storesUser(user uuid.UUID) func(permissions.Relationship) bool {
	return func(relationship permissions.Relationship) bool {
		subject, ok := relationship.User()
		return ok && subject == user
	}
}
