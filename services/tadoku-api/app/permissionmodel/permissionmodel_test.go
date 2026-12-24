package permissionmodel_test

import (
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/app/permissionmodel"
)

func TestNewBuildsTheProductionModel(t *testing.T) {
	t.Parallel()

	if _, err := permissionmodel.New(); err != nil {
		t.Error(err)
	}
}
