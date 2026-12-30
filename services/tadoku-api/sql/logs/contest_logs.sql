-- name: ReadContestLogViews :many
select
  contest_logs.contest_id,
  logs.id,
  logs.user_id,
  users.display_name as user_display_name,
  logs.language_code,
  languages.name as language_name,
  logs.log_activity_id as activity_id,
  coalesce(contest_logs.unit_key, '')::text as unit_key,
  coalesce(
    contest_logs.corrected_description,
    case
      when contest_logs.corrected_at is null then logs.description
    end
  ) as description,
  contest_logs.corrected_at,
  contest_logs.corrected_description,
  contest_logs.amount,
  contest_logs.modifier,
  contest_logs.duration_seconds,
  coalesce(contest_logs.computed_score, contest_logs.score, 0)::real as score,
  logs.created_at,
  contest_logs.tags
from contest_logs
inner join logs on logs.id = contest_logs.log_id
inner join users on users.id = logs.user_id
inner join languages on languages.code = logs.language_code
where logs.id = sqlc.arg(log_id)
  and logs.deleted_at is null
  and (sqlc.narg(contest_id)::uuid is null or contest_logs.contest_id = sqlc.narg(contest_id)::uuid)
order by contest_logs.contest_id;
