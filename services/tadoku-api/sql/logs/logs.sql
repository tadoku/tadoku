-- name: ListDistinctLanguageCodesForUser :many
select distinct language_code
from logs
where logs.user_id = sqlc.arg('user_id')
  and logs.deleted_at is null
order by language_code;

-- name: ListTagSuggestionsForUser :many
select tag, count(*) as usage_count
from log_tags
where user_id = sqlc.arg('user_id')
  and tag ilike '%' || sqlc.arg('query') || '%'
group by tag
order by usage_count desc, tag
limit 30;

-- name: YearlyActivityForUser :many
select
  (round(sum(coalesce(computed_score, score)::float8) * 10000) / 10000)::real as score,
  count(id) as update_count,
  created_at::date as "date"
from logs
where
  user_id = sqlc.arg('user_id')
  and year = sqlc.arg('year')
  and logs.deleted_at is null
group by "date"
order by date asc;

-- name: FetchScoresForProfile :many
select scores.language_code, scores.score, languages.name as language_name
from (
  select
    language_code,
    (round(sum(coalesce(logs.computed_score, logs.score)::float8) * 10000) / 10000)::real as score
  from logs
  where user_id = sqlc.arg('user_id')
    and year = sqlc.arg('year')
    and logs.deleted_at is null
  group by language_code
) scores
inner join lateral (
  select name
  from languages
  where languages.code = scores.language_code
  limit 2
) languages on true
order by scores.score desc, scores.language_code asc;

-- name: YearlyActivitySplitForUser :many
select
  (round(sum(coalesce(logs.computed_score, logs.score)::float8) * 10000) / 10000)::real as score,
  logs.log_activity_id
from logs
where
  user_id = sqlc.arg('user_id')
  and year = sqlc.arg('year')
  and logs.deleted_at is null
group by logs.log_activity_id
order by score desc;

-- name: FetchScoresForContestProfile :many
select
  logs.language_code,
  (round(sum(coalesce(contest_logs.computed_score, contest_logs.score)::float8) * 10000) / 10000)::real as score
from contest_logs
inner join logs
  on logs.id = contest_logs.log_id
where
  contest_logs.contest_id = sqlc.arg('contest_id')
  and logs.user_id = sqlc.arg('user_id')
  and logs.deleted_at is null
group by logs.language_code
order by 2 desc, logs.language_code asc;

-- name: ActivityPerLanguageForContestProfile :many
with eligible_logs as (
  select
    logs.created_at::date as "date",
    logs.language_code,
    coalesce(contest_logs.computed_score, contest_logs.score) as score
  from contest_logs
  inner join logs
    on logs.id = contest_logs.log_id
  where
    contest_logs.contest_id = sqlc.arg('contest_id')
    and logs.user_id = sqlc.arg('user_id')
    and logs.deleted_at is null
)
select
  "date",
  language_code,
  (round(sum(eligible_logs.score::float8) * 10000) / 10000)::real as score
from eligible_logs
group by language_code, "date"
order by "date" asc;

-- name: ListLogsForContest :many
-- filtered_logs reads only contest_logs_log_list, whose copies answer every filter. It is materialized so the count
-- and the page share one scan, and the language check runs once on its rows, against an array read only when a row
-- needs it. Display columns are joined for the page rows alone.
with filters as not materialized (
  select
    sqlc.arg('include_deleted')::boolean as include_deleted,
    sqlc.narg('user_id')::uuid as user_id,
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tag_filter
), filtered_logs as materialized (
  select
    contest_logs.log_id,
    contest_logs.log_created_at,
    contest_logs.language_code
  from contest_logs
  cross join filters
  where
    contest_logs.contest_id = sqlc.arg('contest_id')
    and (filters.include_deleted or contest_logs.log_deleted_at is null)
    and (contest_logs.user_id = filters.user_id or filters.user_id is null)
    and (filters.language_codes is null or contest_logs.language_code = any(filters.language_codes))
    and (filters.activity_ids is null or contest_logs.log_activity_id = any(filters.activity_ids))
    and (filters.tag_filter is null or contest_logs.tags && filters.tag_filter)
    and exists (select 1 from users where users.id = contest_logs.user_id)
), eligible_logs as (
  select filtered_logs.log_id, filtered_logs.log_created_at
  from filtered_logs
  where filtered_logs.language_code = any(array(select languages.code from languages))
), page_keys as (
  select eligible_logs.log_id
  from eligible_logs
  order by eligible_logs.log_created_at desc, eligible_logs.log_id desc
  limit sqlc.arg('page_size')
  offset sqlc.arg('start_from')
), page as (
  select
    logs.id,
    logs.user_id,
    logs.language_code,
    languages.name as language_name,
    logs.log_activity_id as activity_id,
    coalesce(contest_logs.unit_key, '') as unit_key,
    coalesce(
      contest_logs.corrected_description,
      case
        when contest_logs.corrected_at is null then logs.description
      end
    ) as description,
    contest_logs.amount,
    contest_logs.duration_seconds,
    coalesce(contest_logs.computed_score, contest_logs.score) as score,
    contest_logs.score_rule_set_id,
    contest_logs.score_rule_ids,
    contest_logs.score_rates,
    contest_logs.score_source,
    logs.created_at,
    logs.updated_at,
    logs.deleted_at,
    users.display_name as user_display_name,
    contest_logs.tags
  from page_keys
  inner join contest_logs on (
    contest_logs.contest_id = sqlc.arg('contest_id')
    and contest_logs.log_id = page_keys.log_id
  )
  inner join logs on (logs.id = contest_logs.log_id)
  inner join languages on (languages.code = logs.language_code)
  inner join users on (users.id = logs.user_id)
), total as (
  select count(*) as total_size
  from eligible_logs
)
select
  page.id,
  page.user_id,
  page.language_code,
  page.language_name,
  page.activity_id,
  page.unit_key,
  page.description,
  page.amount,
  page.duration_seconds,
  page.score,
  page.score_rule_set_id,
  page.score_rule_ids,
  page.score_rates,
  page.score_source,
  page.created_at,
  page.updated_at,
  page.deleted_at,
  page.user_display_name,
  page.tags,
  total.total_size
from total
left join page on true
order by page.created_at desc, page.id desc;

-- name: ListLogsForUser :many
with eligible_logs as (
  select
    logs.id,
    logs.user_id,
    logs.language_code,
    languages.name as language_name,
    logs.log_activity_id as activity_id,
    coalesce(logs.unit_key, '') as unit_key,
    logs.description,
    logs.amount,
    logs.duration_seconds,
    coalesce(logs.computed_score, logs.score) as score,
    logs.score_rule_set_id,
    logs.score_rule_ids,
    logs.score_rates,
    logs.score_source,
    logs.created_at,
    logs.updated_at,
    logs.deleted_at
  from logs
  inner join languages on (languages.code = logs.language_code)
  where
    (sqlc.arg('include_deleted')::boolean or logs.deleted_at is null)
    and logs.user_id = sqlc.arg('user_id')
    and (sqlc.narg('created_on')::date is null or logs.created_at::date = sqlc.narg('created_on')::date)
), page as (
  select
    eligible_logs.id,
    eligible_logs.user_id,
    eligible_logs.language_code,
    eligible_logs.language_name,
    eligible_logs.activity_id,
    eligible_logs.unit_key,
    eligible_logs.description,
    eligible_logs.amount,
    eligible_logs.duration_seconds,
    eligible_logs.score,
    eligible_logs.score_rule_set_id,
    eligible_logs.score_rule_ids,
    eligible_logs.score_rates,
    eligible_logs.score_source,
    eligible_logs.created_at,
    eligible_logs.updated_at,
    eligible_logs.deleted_at
  from eligible_logs
  order by eligible_logs.created_at desc, eligible_logs.id desc
  limit sqlc.arg('page_size')
  offset sqlc.arg('start_from')
), total as (
  select count(*) as total_size
  from eligible_logs
)
select
  page.id,
  page.user_id,
  page.language_code,
  page.language_name,
  page.activity_id,
  page.unit_key,
  page.description,
  page.amount,
  page.duration_seconds,
  page.score,
  page.score_rule_set_id,
  page.score_rule_ids,
  page.score_rates,
  page.score_source,
  page.created_at,
  page.updated_at,
  page.deleted_at,
  case
    when page.id is null then null::text[]
    else coalesce(
      (select array_agg(tag order by tag) from log_tags where log_id = page.id),
      array[]::text[]
    )::text[]
  end as tags,
  total.total_size
from total
left join page on true
order by page.created_at desc, page.id desc;

-- name: FindLogByID :one
select
  logs.id,
  logs.user_id,
  users.display_name as user_display_name,
  logs.language_code,
  languages.name as language_name,
  logs.log_activity_id as activity_id,
  coalesce(logs.unit_key, '') as unit_key,
  logs.description,
  logs.amount,
  logs.duration_seconds,
  coalesce(logs.computed_score, logs.score) as score,
  logs.score_rule_set_id,
  logs.score_rule_ids,
  logs.score_rates,
  logs.score_source,
  logs.eligible_official_leaderboard,
  logs.created_at,
  logs.updated_at,
  logs.deleted_at,
  coalesce(
    (select array_agg(tag order by tag) from log_tags where log_id = logs.id),
    array[]::text[]
  )::text[] as tags
from logs
inner join lateral (
  select name from languages where code = logs.language_code limit 1
) languages on true
inner join users on (users.id = logs.user_id)
where
  (sqlc.arg('include_deleted')::boolean or logs.deleted_at is null)
  and logs.id = sqlc.arg('id');

-- name: FindAttachedContestRegistrationsForLogs :many
select
  contest_logs.log_id,
  contest_logs.contest_id,
  contests.title,
  contest_registrations.id,
  contests.contest_end,
  case
    when owner_users.deleted_at is not null then sqlc.arg('deleted_organizer_name')::varchar
    else owner_users.display_name
  end::varchar as owner_user_display_name,
  contests.official,
  coalesce(contest_logs.computed_score, contest_logs.score) as score
from contest_logs
inner join contests on (contests.id = contest_logs.contest_id)
inner join logs on (logs.id = contest_logs.log_id)
inner join contest_registrations on (
  contest_registrations.contest_id = contest_logs.contest_id
  and contest_registrations.user_id = logs.user_id
)
inner join users as owner_users on (owner_users.id = contests.owner_user_id)
where log_id = any(sqlc.arg('log_ids')::uuid[])
order by contest_logs.log_id, contest_logs.contest_id;

-- name: LockLogForMutation :one
select user_id, frozen_at
from logs
where id = sqlc.arg('log_id')
  and deleted_at is null
for update;

-- name: FindLogCreatedWithIdempotencyKey :one
select id, created_at, idempotency_fingerprint
from logs
where user_id = sqlc.arg('user_id')
  and idempotency_key = sqlc.arg('idempotency_key')
  and deleted_at is null;

-- name: ReleaseLogIdempotencyKey :exec
update logs
set idempotency_key = null, idempotency_fingerprint = null
where id = sqlc.arg('id');

-- name: CreateLog :exec
insert into logs (
  id, user_id, language_code, log_activity_id, unit_key, amount,
  duration_seconds, computed_score, score_rule_set_id, score_rule_ids, score_rates,
  score_source, eligible_official_leaderboard, description, created_at, updated_at,
  idempotency_key, idempotency_fingerprint, app_id, tags
) values (
  sqlc.arg('id'), sqlc.arg('user_id'), sqlc.arg('language_code'), sqlc.arg('activity_id'),
  sqlc.arg('unit_key'), sqlc.arg('amount'),
  sqlc.arg('duration_seconds'), sqlc.arg('computed_score'), sqlc.arg('score_rule_set_id'),
  sqlc.arg('score_rule_ids'), sqlc.arg('score_rates'), sqlc.arg('score_source'),
  sqlc.arg('eligible_official_leaderboard'), sqlc.arg('description'), sqlc.arg('created_at'),
  sqlc.arg('updated_at'), sqlc.narg('idempotency_key'), sqlc.narg('idempotency_fingerprint'),
  sqlc.narg('app_id'), sqlc.arg('tags')::text[]
);

-- name: CreateContestLog :execrows
insert into contest_logs (
  contest_id, log_id, unit_key, amount, duration_seconds, computed_score,
  score_rule_set_id, score_rule_ids, score_rates, score_source,
  user_id, language_code, log_activity_id, tags, log_created_at
)
select
  (
    select contest_registrations.contest_id
    from contest_registrations
    where contest_registrations.id = sqlc.arg('registration_id')
  ),
  logs.id, sqlc.arg('unit_key'), sqlc.arg('amount'),
  sqlc.arg('duration_seconds'), sqlc.arg('computed_score'),
  sqlc.arg('score_rule_set_id'), sqlc.arg('score_rule_ids'), sqlc.arg('score_rates'),
  sqlc.arg('score_source'),
  logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.created_at
from logs
where logs.id = sqlc.arg('log_id');

-- name: InsertLogTag :exec
insert into log_tags (log_id, user_id, tag)
values (sqlc.arg('log_id'), sqlc.arg('user_id'), sqlc.arg('tag'));

-- name: UpdateLog :exec
update logs
set
  language_code = sqlc.arg('language_code'),
  unit_key = sqlc.arg('unit_key'), amount = sqlc.arg('amount'),
  duration_seconds = sqlc.arg('duration_seconds'),
  computed_score = sqlc.arg('computed_score'), score_rule_set_id = sqlc.arg('score_rule_set_id'),
  score_rule_ids = sqlc.arg('score_rule_ids'), score_rates = sqlc.arg('score_rates'),
  score_source = sqlc.arg('score_source'), description = sqlc.arg('description'),
  tags = sqlc.arg('tags')::text[], updated_at = sqlc.arg('updated_at')
where id = sqlc.arg('log_id')
  and deleted_at is null
  and frozen_at is null;

-- name: UpdateOngoingContestLog :exec
update contest_logs
set
  unit_key = sqlc.arg('unit_key'), amount = sqlc.arg('amount'),
  duration_seconds = sqlc.arg('duration_seconds'), computed_score = sqlc.arg('computed_score'),
  score_rule_set_id = sqlc.arg('score_rule_set_id'), score_rule_ids = sqlc.arg('score_rule_ids'),
  score_rates = sqlc.arg('score_rates'), score_source = sqlc.arg('score_source'),
  user_id = logs.user_id, language_code = logs.language_code, log_activity_id = logs.log_activity_id,
  tags = logs.tags
from contests, logs
where contest_logs.log_id = sqlc.arg('log_id')
  and logs.id = contest_logs.log_id
  and logs.frozen_at is null
  and contest_logs.corrected_at is null
  and contest_logs.contest_id = sqlc.arg('contest_id')
  and contest_logs.contest_id = contests.id
  and contests.contest_end >= sqlc.arg('earliest_unfinished_contest_end');

-- name: UpdateOngoingContestLogs :exec
update contest_logs
set
  unit_key = sqlc.arg('unit_key'), amount = sqlc.arg('amount'),
  duration_seconds = sqlc.arg('duration_seconds'), computed_score = sqlc.arg('computed_score'),
  score_rule_set_id = sqlc.arg('score_rule_set_id'), score_rule_ids = sqlc.arg('score_rule_ids'),
  score_rates = sqlc.arg('score_rates'), score_source = sqlc.arg('score_source'),
  user_id = logs.user_id, language_code = logs.language_code, log_activity_id = logs.log_activity_id,
  tags = logs.tags
from contests, logs
where contest_logs.log_id = sqlc.arg('log_id')
  and logs.id = contest_logs.log_id
  and logs.frozen_at is null
  and contest_logs.corrected_at is null
  and contest_logs.contest_id = contests.id
  and contests.contest_end >= sqlc.arg('earliest_unfinished_contest_end');

-- name: DeleteLogTags :exec
delete from log_tags where log_id = sqlc.arg('log_id');

-- name: DetachContestLog :exec
delete from contest_logs
where log_id = sqlc.arg('log_id')
  and contest_id = sqlc.arg('contest_id');

-- name: ListAttachedContestOfficialFlags :many
select contest_logs.log_id, contests.official
from contest_logs
inner join contests on contests.id = contest_logs.contest_id
where contest_logs.log_id = any(sqlc.arg('log_ids')::uuid[]);

-- name: SetLogOfficialEligibility :exec
update logs
set
  eligible_official_leaderboard = changes.eligible,
  updated_at = sqlc.arg('updated_at')
from (
  select unnest(sqlc.arg('log_ids')::uuid[]), unnest(sqlc.arg('eligible')::boolean[])
) as changes (log_id, eligible)
where logs.id = changes.log_id;

-- name: ListAttachedContests :many
select contest_logs.contest_id, contests.contest_end
from contest_logs
inner join contests on contests.id = contest_logs.contest_id
where contest_logs.log_id = sqlc.arg('log_id')
order by contest_logs.contest_id;

-- name: SoftDeleteLog :exec
update logs
set deleted_at = sqlc.arg('deleted_at')
where id = sqlc.arg('log_id')
  and deleted_at is null
  and frozen_at is null;

-- name: MarkOngoingContestLogsDeleted :exec
update contest_logs
set log_deleted_at = logs.deleted_at
from contests, logs
where contest_logs.log_id = sqlc.arg('log_id')
  and logs.id = contest_logs.log_id
  and logs.deleted_at is not null
  and contest_logs.contest_id = contests.id
  and contests.contest_end >= sqlc.arg('earliest_unfinished_contest_end');

-- name: ListActiveLogsForUserAfter :many
select
  logs.id,
  logs.created_at,
  logs.language_code,
  languages.name as language_name,
  logs.log_activity_id,
  logs.amount,
  logs.unit_key,
  logs.duration_seconds,
  coalesce(logs.computed_score, logs.score) as score,
  coalesce(
    (select array_agg(tag order by tag collate "C") from log_tags where log_id = logs.id),
    array[]::text[]
  )::text[] as tags,
  logs.description
from logs
inner join languages on languages.code = logs.language_code
where logs.user_id = sqlc.arg('user_id')
  and logs.deleted_at is null
  and (
    sqlc.narg('after_created_at')::timestamp is null
    or (logs.created_at, logs.id) > (
      sqlc.narg('after_created_at')::timestamp,
      sqlc.narg('after_id')::uuid
    )
  )
order by logs.created_at, logs.id
limit sqlc.arg('batch_size');

-- name: CountAppLogsSince :one
select count(*)
from logs
where tenant = current_setting('tadoku.tenant')
  and app_id = @app_id
  and created_at >= @since;
