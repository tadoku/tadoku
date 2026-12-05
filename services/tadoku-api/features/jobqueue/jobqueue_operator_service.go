package jobqueue

import (
	"context"
	"errors"
	"strings"

	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

// RequireRowSecurity fails unless row-level security applies to the connected role on jobs, so operator commands see
// and change only the tenants their scope admits. The owner role bypasses it.
func (s *Service) RequireRowSecurity(ctx context.Context) error {
	active, err := s.repository.RowSecurityActive(ctx)
	if err != nil {
		return err
	}
	if !active {
		return errors.New(
			"row-level security does not apply to this database role; connect as the runtime role, not the owner",
		)
	}
	return nil
}

// Counts groups jobs by tenant, type and state. A filter ending in "." matches every version of a type.
func (s *Service) Counts(ctx context.Context, filter string) ([]JobCount, error) {
	if filter == "" {
		return s.repository.CountJobs(ctx, nil)
	}
	return s.repository.CountJobs(ctx, &filter)
}

// Outstanding lists the jobs that are not completed, for one type or, with a filter ending in ".", every version.
func (s *Service) Outstanding(ctx context.Context, filter string) ([]JobDetail, error) {
	if strings.TrimSpace(filter) == "" {
		return nil, errx.NewInvalidInputError("job type filter must not be empty")
	}
	return s.repository.OutstandingJobs(ctx, filter)
}

// Find returns the job with id in any state, or nothing when the scope does not admit it.
func (s *Service) Find(ctx context.Context, id int64) ([]JobDetail, error) {
	if id < 1 {
		return nil, errx.NewInvalidInputError("job ID must be positive")
	}
	return s.repository.FindJob(ctx, id)
}

func (s *Service) RetirementBlockers(ctx context.Context, typ jobs.Type) ([]RetirementBlocker, error) {
	if typ == "" {
		return nil, errx.NewInvalidInputError("job type must not be empty")
	}
	return s.repository.RetirementBlockers(ctx, typ)
}

func (s *Service) Outcome(ctx context.Context, id int64) (Outcome, error) {
	if id < 1 {
		return Outcome{}, errx.NewInvalidInputError("job ID must be positive")
	}
	return s.repository.Outcome(ctx, id)
}
