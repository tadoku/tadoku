-- name: BoardVersion :one
select coalesce((select version from leaderboard_versions where board = sqlc.arg('board')::text), 0)::bigint as version;

-- name: ContestLeaderboard :many
with scores as (
  select logs.user_id, sum(coalesce(contest_logs.computed_score, contest_logs.score)) as score
  from contest_logs
  inner join logs on logs.id = contest_logs.log_id
  where contest_logs.contest_id = sqlc.arg('contest_id')
    and logs.deleted_at is null
  group by logs.user_id
)
select contest_registrations.user_id, coalesce(scores.score, 0)::real as score
from contest_registrations
inner join users on users.id = contest_registrations.user_id
left join scores on scores.user_id = contest_registrations.user_id
where contest_registrations.contest_id = sqlc.arg('contest_id')
  and contest_registrations.deleted_at is null;

-- name: ContestBoard :one
select contests.contest_end
from contests
inner join users on users.id = contests.owner_user_id
where contests.id = sqlc.arg('id')
  and contests.deleted_at is null;

-- name: YearlyLeaderboard :many
select logs.user_id, sum(coalesce(logs.computed_score, logs.score))::real as score
from logs
inner join users on users.id = logs.user_id
  and users.deleted_at is null
where logs.eligible_official_leaderboard = true
  and logs.deleted_at is null
  and logs.year = sqlc.arg('year')::smallint
group by logs.user_id
having sum(coalesce(logs.computed_score, logs.score)) > 0;

-- name: GlobalLeaderboard :many
select logs.user_id, sum(coalesce(logs.computed_score, logs.score))::real as score
from logs
inner join users on users.id = logs.user_id
  and users.deleted_at is null
where logs.eligible_official_leaderboard = true
  and logs.deleted_at is null
group by logs.user_id
having sum(coalesce(logs.computed_score, logs.score)) > 0;
