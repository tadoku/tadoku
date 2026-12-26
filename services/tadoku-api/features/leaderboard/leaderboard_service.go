package leaderboard

import (
	"bytes"
	"cmp"
	"context"
	"log/slog"
	"math"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type readOutcome string

const (
	readHit      readOutcome = "hit"
	readRebuild  readOutcome = "rebuild"
	readFiltered readOutcome = "filtered"
	readFallback readOutcome = "fallback"
)

// ContestEnd returns the last day of a contest, or a not-found error when it is deleted or missing. The contests
// feature owns contests and answers it.
type ContestEnd func(ctx context.Context, contestID uuid.UUID) (time.Time, error)

type Service struct {
	repository *Repository
	cache      *Cache
	contestEnd ContestEnd
	reads      *prometheus.CounterVec
}

// NewService registers tadoku_api_leaderboard_reads_total with registerer and panics if it is already registered.
func NewService(
	repository *Repository,
	cache *Cache,
	contestEnd ContestEnd,
	registerer prometheus.Registerer,
) *Service {
	reads := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "tadoku_api_leaderboard_reads_total",
		Help: "Successful leaderboard reads by how they were served.",
	}, []string{"outcome", "tenant_kind"})
	registerer.MustRegister(reads)
	for _, outcome := range []readOutcome{readHit, readRebuild, readFiltered, readFallback} {
		reads.WithLabelValues(string(outcome), "production")
	}

	return &Service{
		repository: repository,
		cache:      cache,
		contestEnd: contestEnd,
		reads:      reads,
	}
}

func (s *Service) countRead(ctx context.Context, outcome readOutcome) {
	s.reads.WithLabelValues(string(outcome), tenant.MetricKind(ctx)).Inc()
}

func (s *Service) FetchContest(ctx context.Context, request ContestRequest) (*Leaderboard, error) {
	filter, err := request.Filters.parse()
	if err != nil {
		return nil, err
	}

	if filter.empty() {
		return s.fetchCached(ctx, request.Page, contestBoard(request.ContestID), s.loadContest(request.ContestID))
	}
	return s.fetchFiltered(ctx, request.Page, func(ctx context.Context) ([]score, error) {
		if _, err := s.contestEnd(ctx, request.ContestID); err != nil {
			return nil, err
		}
		return s.repository.filteredContestScores(ctx, request.ContestID, filter)
	})
}

// FetchContestEntry returns ErrEntryNotFound when the contest exists but the user is not on its board.
func (s *Service) FetchContestEntry(ctx context.Context, request ContestEntryRequest) (*Entry, error) {
	board, err := s.readBoard(
		ctx,
		contestBoard(request.ContestID),
		s.loadContest(request.ContestID),
		func(scores []score) *page { return memberOf(scores, request.UserID) },
		func(ctx context.Context, key string, version int64) (*page, bool, error) {
			return s.cache.fetchMember(ctx, key, version, request.UserID)
		},
	)
	if err != nil {
		return nil, err
	}

	entries := buildEntries(board)
	if len(entries) == 0 {
		return nil, ErrEntryNotFound
	}
	return &entries[0], nil
}

// FetchContestFacets may return counts shared with other callers; callers must not modify them.
func (s *Service) FetchContestFacets(ctx context.Context, request ContestFacetsRequest) (*Facets, error) {
	filter, err := request.Filters.parse()
	if err != nil {
		return nil, err
	}

	if _, err := s.contestEnd(ctx, request.ContestID); err != nil {
		return nil, err
	}
	return s.cachedFacets(ctx, contestBoard(request.ContestID), filter, func(ctx context.Context) (*Facets, error) {
		return s.repository.contestFacets(ctx, request.ContestID, filter)
	})
}

func (s *Service) loadContest(contestID uuid.UUID) func(context.Context) ([]score, error) {
	return func(ctx context.Context) ([]score, error) {
		if _, err := s.contestEnd(ctx, contestID); err != nil {
			return nil, err
		}
		return s.repository.contestScores(ctx, contestID)
	}
}

func (s *Service) FetchYearly(ctx context.Context, request YearlyRequest) (*Leaderboard, error) {
	if err := request.Validate(); err != nil {
		return nil, err
	}
	filter, err := request.Filters.parse()
	if err != nil {
		return nil, err
	}

	year := int16(request.Year)
	if filter.empty() {
		load := func(ctx context.Context) ([]score, error) { return s.repository.yearlyScores(ctx, year) }
		return s.fetchCached(ctx, request.Page, yearlyBoard(year), load)
	}
	return s.fetchFiltered(ctx, request.Page, func(ctx context.Context) ([]score, error) {
		return s.repository.filteredYearlyScores(ctx, year, filter)
	})
}

func (s *Service) FetchGlobal(ctx context.Context, request Request) (*Leaderboard, error) {
	filter, err := request.Filters.parse()
	if err != nil {
		return nil, err
	}

	if filter.empty() {
		return s.fetchCached(ctx, request.Page, globalBoard, s.repository.globalScores)
	}
	return s.fetchFiltered(ctx, request.Page, func(ctx context.Context) ([]score, error) {
		return s.repository.filteredGlobalScores(ctx, filter)
	})
}

// FetchYearlyFacets may return counts shared with other callers; callers must not modify them.
func (s *Service) FetchYearlyFacets(ctx context.Context, request YearlyFacetsRequest) (*Facets, error) {
	if err := validateYear(request.Year); err != nil {
		return nil, err
	}
	filter, err := request.Filters.parse()
	if err != nil {
		return nil, err
	}
	year := int16(request.Year)
	return s.cachedFacets(ctx, yearlyBoard(year), filter, func(ctx context.Context) (*Facets, error) {
		return s.repository.yearlyFacets(ctx, year, filter)
	})
}

// FetchGlobalFacets may return counts shared with other callers; callers must not modify them.
func (s *Service) FetchGlobalFacets(ctx context.Context, filters Filters) (*Facets, error) {
	filter, err := filters.parse()
	if err != nil {
		return nil, err
	}
	return s.cachedFacets(ctx, globalBoard, filter, func(ctx context.Context) (*Facets, error) {
		return s.repository.globalFacets(ctx, filter)
	})
}

// cachedFacets serves the filter counts of board b under f from the cache, keyed by the board's current version, and
// loads them on a miss. Counts can lag a write that keeps the version by up to facetsTTL; the boards are not cached
// here.
func (s *Service) cachedFacets(
	ctx context.Context,
	b board,
	f filter,
	load func(context.Context) (*Facets, error),
) (*Facets, error) {
	version, err := s.repository.boardVersion(ctx, b)
	if err != nil {
		return nil, err
	}
	key, err := s.cache.facetsKey(ctx, b, version, f)
	if err != nil {
		return nil, err
	}
	return s.cache.facets.get(ctx, key, load)
}

// fetchCached pages the cached board, which load rebuilds from every score on it.
func (s *Service) fetchCached(
	ctx context.Context,
	request paging.Page,
	b board,
	load func(context.Context) ([]score, error),
) (*Leaderboard, error) {
	board, err := s.readBoard(
		ctx,
		b,
		load,
		func(scores []score) *page { return pageOf(scores, request) },
		func(ctx context.Context, key string, version int64) (*page, bool, error) {
			return s.cache.fetchPage(ctx, key, version, int64(request.Offset32()), request.Size())
		},
	)
	if err != nil {
		return nil, err
	}
	return result(board, request), nil
}

// loadRoundedScores rounds each total once to four decimal places before caching or ranking.
func loadRoundedScores(ctx context.Context, load func(context.Context) ([]score, error)) ([]score, error) {
	scores, err := load(ctx)
	if err != nil {
		return nil, err
	}
	const scale = 10_000
	for i := range scores {
		scores[i].value = math.Round(scores[i].value*scale) / scale
	}
	return scores, nil
}

// fetchFiltered pages the scores load reads from Postgres; filtered boards are never cached.
func (s *Service) fetchFiltered(
	ctx context.Context,
	request paging.Page,
	load func(context.Context) ([]score, error),
) (*Leaderboard, error) {
	scores, err := loadRoundedScores(ctx, load)
	if err != nil {
		return nil, err
	}
	s.countRead(ctx, readFiltered)
	return result(pageOf(scores, request), request), nil
}

// readBoard serves a page of the cached board built from the board's current version, rebuilding it on a miss, so
// every view of a board agrees. load must return every score on the board. The version is read before load, so a
// board is never published under a version newer than its scores.
func (s *Service) readBoard(
	ctx context.Context,
	b board,
	load func(context.Context) ([]score, error),
	cut func([]score) *page,
	cached func(ctx context.Context, key string, version int64) (*page, bool, error),
) (*page, error) {
	key, err := s.cache.boardKey(ctx, b)
	if err != nil {
		return nil, err
	}
	version, err := s.repository.boardVersion(ctx, b)
	if err != nil {
		return nil, err
	}

	hit, exists, err := cached(ctx, key, version)
	if err != nil {
		slog.WarnContext(ctx, "leaderboard cache unavailable; falling back to Postgres", "board", b, "error", err)
		scores, err := loadRoundedScores(ctx, load)
		if err != nil {
			return nil, err
		}
		s.countRead(ctx, readFallback)
		return cut(scores), nil
	}
	if exists {
		s.countRead(ctx, readHit)
		return hit, nil
	}

	scores, err := loadRoundedScores(ctx, load)
	if err != nil {
		return nil, err
	}
	outcome := readRebuild
	if _, err := s.cache.rebuild(ctx, key, scores, version); err != nil {
		slog.WarnContext(ctx, "leaderboard cache rebuild failed; falling back to Postgres", "board", b, "error", err)
		outcome = readFallback
	}
	s.countRead(ctx, outcome)
	return cut(scores), nil
}

// pageOf sorts scores into the cache's order and cuts the request's page from them.
func pageOf(scores []score, request paging.Page) *page {
	sortBoard(scores)
	return cutPage(scores, int(request.Offset32()), request.Size())
}

// memberOf sorts scores into the cache's order and cuts the page holding only userID, or an empty page when userID has
// no score.
func memberOf(scores []score, userID uuid.UUID) *page {
	sortBoard(scores)
	return memberAt(scores, userID)
}

// memberAt cuts the page holding only userID from scores in the cache's order, or an empty page when userID has no
// score.
func memberAt(scores []score, userID uuid.UUID) *page {
	index := slices.IndexFunc(scores, func(item score) bool { return item.userID == userID })
	if index < 0 {
		return &page{totalCount: len(scores)}
	}
	return cutPage(scores, index, 1)
}

func sortBoard(scores []score) {
	slices.SortFunc(scores, func(a, b score) int {
		if order := cmp.Compare(b.value, a.value); order != 0 {
			return order
		}
		return bytes.Compare(b.userID[:], a.userID[:])
	})
}

func cutPage(scores []score, offset, size int) *page {
	start := min(offset, len(scores))
	board := &page{
		scores:     scores[start:min(start+size, len(scores))],
		offset:     offset,
		totalCount: len(scores),
	}
	if len(board.scores) == 0 {
		return board
	}

	first, last := board.scores[0].value, board.scores[len(board.scores)-1].value
	for _, item := range scores {
		if item.value > first {
			board.aboveFirst++
		}
		if item.value >= last {
			board.throughLast++
		}
	}
	return board
}

func buildEntries(board *page) []Entry {
	entries := make([]Entry, len(board.scores))
	if len(entries) == 0 {
		return entries
	}

	rank := board.aboveFirst + 1
	for i, item := range board.scores {
		if i > 0 && item.value < board.scores[i-1].value {
			rank = board.offset + i + 1
		}
		entries[i] = Entry{
			Rank:   rank,
			UserID: item.userID,
			Score:  float32(item.value),
		}
	}

	for i := 1; i < len(entries); i++ {
		if entries[i].Rank == entries[i-1].Rank {
			entries[i].IsTie = true
			entries[i-1].IsTie = true
		}
	}
	if board.aboveFirst < board.offset {
		entries[0].IsTie = true
	}
	if board.throughLast > board.offset+len(entries) {
		entries[len(entries)-1].IsTie = true
	}
	return entries
}
