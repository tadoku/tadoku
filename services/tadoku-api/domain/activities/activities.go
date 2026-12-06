package activities

import "slices"

type ActivityInputType string

const (
	ActivityInputTypeAmountPrimary ActivityInputType = "amount_primary"
	ActivityInputTypeTimePrimary   ActivityInputType = "time_primary"
)

var catalog = []Activity{
	{ID: 1, Name: "Reading", Default: true, InputType: ActivityInputTypeAmountPrimary, legacyDurationRate: .2},
	{ID: 2, Name: "Listening", Default: true, InputType: ActivityInputTypeTimePrimary, legacyDurationRate: .4},
	{ID: 3, Name: "Writing", Default: false, InputType: ActivityInputTypeAmountPrimary, legacyDurationRate: .2},
	{ID: 4, Name: "Speaking", Default: false, InputType: ActivityInputTypeTimePrimary, legacyDurationRate: .5},
	{ID: 5, Name: "Study", Default: false, InputType: ActivityInputTypeTimePrimary, legacyDurationRate: .5},
}

type Activity struct {
	ID                 int32
	Name               string
	Default            bool
	InputType          ActivityInputType
	legacyDurationRate float32
}

func All() []Activity { return append([]Activity(nil), catalog...) }

func Find(id int32) (Activity, bool) {
	i := slices.IndexFunc(catalog, func(activity Activity) bool { return activity.ID == id })
	if i < 0 {
		return Activity{}, false
	}
	return catalog[i], true
}

func LegacyDurationScorePerMinute(id int32) (float32, bool) {
	activity, ok := Find(id)
	return activity.legacyDurationRate, ok
}
