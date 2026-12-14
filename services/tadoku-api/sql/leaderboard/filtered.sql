-- name: FilteredContestLeaderboard :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
), scores as (
  select logs.user_id, sum(coalesce(contest_logs.computed_score, contest_logs.score)) as score
  from contest_logs
  inner join logs on logs.id = contest_logs.log_id
  cross join filters
  where contest_logs.contest_id = sqlc.arg('contest_id')
    and logs.deleted_at is null
    and (filters.language_codes is null or logs.language_code = any(filters.language_codes))
    and (filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids))
    and (
      filters.tags is null
      or exists (
        select 1
        from log_tags
        where
          log_tags.log_id = logs.id
          and log_tags.tag = any(filters.tags)
      )
    )
  group by logs.user_id
)
select contest_registrations.user_id, coalesce(scores.score, 0)::real as score
from contest_registrations
inner join users on users.id = contest_registrations.user_id
inner join scores on scores.user_id = contest_registrations.user_id
where contest_registrations.contest_id = sqlc.arg('contest_id')
  and contest_registrations.deleted_at is null;

-- name: ContestLeaderboardFacets :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
), board as materialized (
  select
    logs.id,
    logs.user_id,
    logs.language_code,
    logs.log_activity_id,
    filters.language_codes is null or logs.language_code = any(filters.language_codes) as language_matches,
    filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids) as activity_matches,
    filters.tags is null or exists (
      select 1
      from log_tags
      where
        log_tags.log_id = logs.id
        and log_tags.tag = any(filters.tags)
    ) as tag_matches
  from contest_logs
  inner join logs on logs.id = contest_logs.log_id
  inner join contest_registrations on contest_registrations.contest_id = contest_logs.contest_id
    and contest_registrations.user_id = logs.user_id
    and contest_registrations.deleted_at is null
  inner join users on users.id = logs.user_id
  cross join filters
  where contest_logs.contest_id = sqlc.arg('contest_id')
    and logs.deleted_at is null
    and (
      filters.language_codes is null
      or filters.activity_ids is null
      or logs.language_code = any(filters.language_codes)
      or logs.log_activity_id = any(filters.activity_ids)
    )
)
select 'language'::text as facet, language_code::text as value, count(distinct user_id)::integer as participants
from board
where activity_matches
  and tag_matches
group by language_code
union all
select 'activity'::text, log_activity_id::text, count(distinct user_id)::integer
from board
where language_matches
  and tag_matches
group by log_activity_id
union all
(
  select 'tag'::text, log_tags.tag::text, count(distinct board.user_id)::integer as participants
  from board
  inner join log_tags on log_tags.log_id = board.id
  where board.language_matches
    and board.activity_matches
  group by log_tags.tag
  order by participants desc, log_tags.tag collate "C" asc
  limit 20
);

-- name: FilteredYearlyLeaderboard :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
)
select scores.user_id, scores.score::real as score
from (
  select logs.user_id, sum(coalesce(logs.computed_score, logs.score)) as score
  from logs
  cross join filters
  where logs.eligible_official_leaderboard = true
    and logs.deleted_at is null
    and logs.year = sqlc.arg('year')::smallint
    and (filters.language_codes is null or logs.language_code = any(filters.language_codes))
    and (filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids))
    and (
      filters.tags is null
      or exists (
        select 1
        from log_tags
        where
          log_tags.log_id = logs.id
          and log_tags.tag = any(filters.tags)
      )
    )
  group by logs.user_id
  having sum(coalesce(logs.computed_score, logs.score)) > 0
) scores
inner join users on users.id = scores.user_id
  and users.deleted_at is null;

-- name: FilteredGlobalLeaderboard :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
)
select scores.user_id, scores.score::real as score
from (
  select logs.user_id, sum(coalesce(logs.computed_score, logs.score)) as score
  from logs
  cross join filters
  where logs.eligible_official_leaderboard = true
    and logs.deleted_at is null
    and (filters.language_codes is null or logs.language_code = any(filters.language_codes))
    and (filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids))
    and (
      filters.tags is null
      or exists (
        select 1
        from log_tags
        where
          log_tags.log_id = logs.id
          and log_tags.tag = any(filters.tags)
      )
    )
  group by logs.user_id
  having sum(coalesce(logs.computed_score, logs.score)) > 0
) scores
inner join users on users.id = scores.user_id
  and users.deleted_at is null;

-- name: YearlyLeaderboardFacets :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
), board as materialized (
  select
    logs.id,
    logs.user_id,
    logs.language_code,
    logs.log_activity_id,
    coalesce(logs.computed_score, logs.score) as score,
    filters.language_codes is null or logs.language_code = any(filters.language_codes) as language_matches,
    filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids) as activity_matches,
    filters.tags is null or exists (
      select 1
      from log_tags
      where
        log_tags.log_id = logs.id
        and log_tags.tag = any(filters.tags)
    ) as tag_matches
  from logs
  inner join users on users.id = logs.user_id
    and users.deleted_at is null
  cross join filters
  where logs.eligible_official_leaderboard = true
    and logs.deleted_at is null
    and (
      filters.language_codes is null
      or filters.activity_ids is null
      or logs.language_code = any(filters.language_codes)
      or logs.log_activity_id = any(filters.activity_ids)
    )
    and logs.year = sqlc.arg('year')::smallint
), people as (
  select
    grouping(board.language_code) as by_activity,
    board.language_code,
    board.log_activity_id,
    sum(board.score) filter (where board.activity_matches and board.tag_matches) as language_score,
    sum(board.score) filter (where board.language_matches and board.tag_matches) as activity_score
  from board
  where board.tag_matches
  group by grouping sets ((board.language_code, board.user_id), (board.log_activity_id, board.user_id))
), tag_people as (
  select log_tags.tag::text as tag
  from board
  inner join log_tags on log_tags.log_id = board.id
  where board.language_matches
    and board.activity_matches
  group by log_tags.tag, board.user_id
  having sum(board.score) > 0
)
select 'language'::text as facet, language_code::text as value, count(*)::integer as participants
from people
where by_activity = 0
  and language_score > 0
group by language_code
union all
select 'activity'::text, log_activity_id::text, count(*)::integer
from people
where by_activity = 1
  and activity_score > 0
group by log_activity_id
union all
(
  select 'tag'::text, tag, count(*)::integer as participants
  from tag_people
  group by tag
  order by participants desc, tag collate "C" asc
  limit 20
);

-- name: GlobalLeaderboardFacets :many
with filters as not materialized (
  select
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tags
), board as materialized (
  select
    logs.id,
    logs.user_id,
    logs.language_code,
    logs.log_activity_id,
    coalesce(logs.computed_score, logs.score) as score,
    filters.language_codes is null or logs.language_code = any(filters.language_codes) as language_matches,
    filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids) as activity_matches,
    filters.tags is null or exists (
      select 1
      from log_tags
      where
        log_tags.log_id = logs.id
        and log_tags.tag = any(filters.tags)
    ) as tag_matches
  from logs
  inner join users on users.id = logs.user_id
    and users.deleted_at is null
  cross join filters
  where logs.eligible_official_leaderboard = true
    and logs.deleted_at is null
    and (
      filters.language_codes is null
      or filters.activity_ids is null
      or logs.language_code = any(filters.language_codes)
      or logs.log_activity_id = any(filters.activity_ids)
    )
), people as (
  select
    grouping(board.language_code) as by_activity,
    board.language_code,
    board.log_activity_id,
    sum(board.score) filter (where board.activity_matches and board.tag_matches) as language_score,
    sum(board.score) filter (where board.language_matches and board.tag_matches) as activity_score
  from board
  where board.tag_matches
  group by grouping sets ((board.language_code, board.user_id), (board.log_activity_id, board.user_id))
), tag_people as (
  select log_tags.tag::text as tag
  from board
  inner join log_tags on log_tags.log_id = board.id
  where board.language_matches
    and board.activity_matches
  group by log_tags.tag, board.user_id
  having sum(board.score) > 0
)
select 'language'::text as facet, language_code::text as value, count(*)::integer as participants
from people
where by_activity = 0
  and language_score > 0
group by language_code
union all
select 'activity'::text, log_activity_id::text, count(*)::integer
from people
where by_activity = 1
  and activity_score > 0
group by log_activity_id
union all
(
  select 'tag'::text, tag, count(*)::integer as participants
  from tag_people
  group by tag
  order by participants desc, tag collate "C" asc
  limit 20
);
