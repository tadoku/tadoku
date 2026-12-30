-- name: ListUserLogsForContest :many
with filters as not materialized (
  select
    sqlc.arg('include_deleted')::boolean as include_deleted,
    sqlc.narg('language_codes')::text[] as language_codes,
    sqlc.narg('activity_ids')::smallint[] as activity_ids,
    sqlc.narg('tags')::text[] as tag_filter
), eligible_logs as (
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
    contest_logs.modifier,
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
  from contest_logs
  inner join logs on (logs.id = contest_logs.log_id)
  inner join languages on (languages.code = logs.language_code)
  inner join users on (users.id = logs.user_id)
  cross join filters
  where
    (filters.include_deleted or logs.deleted_at is null)
    and (filters.language_codes is null or logs.language_code = any(filters.language_codes))
    and (filters.activity_ids is null or logs.log_activity_id = any(filters.activity_ids))
    and (filters.tag_filter is null or contest_logs.tags && filters.tag_filter)
    and contest_logs.contest_id = sqlc.arg('contest_id')
    and contest_logs.user_id = sqlc.arg('user_id')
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
    eligible_logs.modifier,
    eligible_logs.duration_seconds,
    eligible_logs.score,
    eligible_logs.score_rule_set_id,
    eligible_logs.score_rule_ids,
    eligible_logs.score_rates,
    eligible_logs.score_source,
    eligible_logs.created_at,
    eligible_logs.updated_at,
    eligible_logs.deleted_at,
    eligible_logs.user_display_name,
    eligible_logs.tags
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
  page.modifier,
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
