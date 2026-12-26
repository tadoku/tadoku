-- name: BoardVersion :one
select coalesce((select version from leaderboard_versions where board = sqlc.arg('board')::text), 0)::bigint as version;

-- name: ContestLeaderboard :many
with scores as (
  select contest_logs.user_id, sum(coalesce(contest_logs.computed_score, contest_logs.score)::float8) as score
  from contest_logs
  where contest_logs.contest_id = sqlc.arg('contest_id')
    and contest_logs.log_deleted_at is null
  group by contest_logs.user_id
)
select contest_registrations.user_id, coalesce(scores.score, 0)::float8 as score
from contest_registrations
inner join users on users.id = contest_registrations.user_id
left join scores on scores.user_id = contest_registrations.user_id
where contest_registrations.contest_id = sqlc.arg('contest_id')
  and contest_registrations.deleted_at is null;

-- name: YearlyLeaderboard :many
select logs.user_id, sum(coalesce(logs.computed_score, logs.score)::float8)::float8 as score
from logs
inner join users on users.id = logs.user_id
  and users.deleted_at is null
where logs.eligible_official_leaderboard = true
  and logs.deleted_at is null
  and logs.year = sqlc.arg('year')::smallint
group by logs.user_id
having sum(coalesce(logs.computed_score, logs.score)::float8) > 0;

-- name: GlobalLeaderboard :many
select logs.user_id, sum(coalesce(logs.computed_score, logs.score)::float8)::float8 as score
from logs
inner join users on users.id = logs.user_id
  and users.deleted_at is null
where logs.eligible_official_leaderboard = true
  and logs.deleted_at is null
group by logs.user_id
having sum(coalesce(logs.computed_score, logs.score)::float8) > 0;
