-- name: ListContests :many
with matches as materialized (
  select
    contests.id,
    owner_user_id,
    "private",
    contest_start,
    contest_end,
    registration_end,
    title,
    "description",
    language_code_allow_list,
    activity_type_id_allow_list,
    official,
    contests.created_at,
    contests.updated_at,
    contests.deleted_at
  from contests
  where
    (sqlc.arg(include_deleted)::boolean or contests.deleted_at is null)
    and (owner_user_id = sqlc.narg(user_id)::uuid or sqlc.narg(user_id)::uuid is null)
    and official = sqlc.arg(official)
    and (contest_start > sqlc.narg(starts_after)::date or sqlc.narg(starts_after)::date is null)
    and (
      "private" = false
      or sqlc.arg(include_private)::boolean
      or owner_user_id = sqlc.narg(private_owner_id)::uuid
    )
    and exists (
      select 1
      from users
      where users.id = contests.owner_user_id
    )
), page as (
  select
    matches.id,
    matches.owner_user_id,
    case
      when users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
      else users.display_name
    end::varchar as owner_user_display_name,
    matches."private",
    matches.contest_start,
    matches.contest_end,
    matches.registration_end,
    matches.title,
    matches."description",
    matches.language_code_allow_list,
    matches.activity_type_id_allow_list,
    matches.official,
    matches.created_at,
    matches.updated_at,
    matches.deleted_at
  from matches
  inner join users on users.id = matches.owner_user_id
  order by
    case
      when sqlc.narg(starts_after)::date is not null then matches.contest_start
    end asc,
    matches.created_at desc,
    matches.id desc
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
), total as (
  select count(*) as total_size
  from matches
)
select
  page.id,
  page.owner_user_id,
  page.owner_user_display_name,
  page."private",
  page.contest_start,
  page.contest_end,
  page.registration_end,
  page.title,
  page."description",
  page.language_code_allow_list,
  page.activity_type_id_allow_list,
  page.official,
  page.created_at,
  page.updated_at,
  page.deleted_at,
  total.total_size
from total
left join page on true
order by
  case
    when sqlc.narg(starts_after)::date is not null then page.contest_start
  end asc,
  page.created_at desc,
  page.id desc;

-- name: CountContestsCreatedByUserForYear :one
select count(id)
from contests
where owner_user_id = sqlc.arg(owner_user_id)
  and extract(year from created_at) = sqlc.arg(year)::integer;

-- name: CreateContest :exec
insert into contests (
  id,
  owner_user_id,
  owner_user_display_name,
  official,
  "private",
  contest_start,
  contest_end,
  registration_end,
  title,
  "description",
  language_code_allow_list,
  activity_type_id_allow_list,
  created_at,
  updated_at
) values (
  sqlc.arg(id),
  sqlc.arg(owner_user_id),
  sqlc.arg(owner_user_display_name),
  sqlc.arg(official),
  sqlc.arg(private),
  sqlc.arg(contest_start),
  sqlc.arg(contest_end),
  sqlc.arg(registration_end),
  sqlc.arg(title),
  sqlc.narg(description),
  sqlc.arg(language_code_allow_list),
  sqlc.arg(activity_type_id_allow_list),
  sqlc.arg(created_at),
  sqlc.arg(updated_at)
);

-- name: FindContestByID :one
select
  contests.id,
  owner_user_id,
  case
    when users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
    else users.display_name
  end::varchar as owner_user_display_name,
  "private",
  contest_start,
  contest_end,
  registration_end,
  title,
  "description",
  language_code_allow_list,
  activity_type_id_allow_list,
  official,
  contests.created_at,
  contests.updated_at,
  contests.deleted_at
from contests
inner join users on users.id = contests.owner_user_id
where
  contests.id = sqlc.arg(id)
  and (sqlc.arg(include_deleted)::boolean or contests.deleted_at is null)
order by contests.created_at desc;

-- name: FindLatestOfficialContest :one
select
  contests.id,
  owner_user_id,
  case
    when users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
    else users.display_name
  end::varchar as owner_user_display_name,
  "private",
  contest_start,
  contest_end,
  registration_end,
  title,
  "description",
  language_code_allow_list,
  activity_type_id_allow_list,
  official,
  contests.created_at,
  contests.updated_at,
  contests.deleted_at
from contests
inner join users on users.id = contests.owner_user_id
where official = true
order by contest_start desc
limit 1;

-- name: FetchContestSummary :one
select
  coalesce(round(sum(
    case
      when logs.id is null then null
      else coalesce(contest_logs.computed_score, contest_logs.score)::float8
    end
  ) * 10000) / 10000, 0)::real as total_score,
  count(distinct logs.user_id) as participant_count,
  count(distinct logs.language_code) as language_count
from contests
left join contest_logs on contest_logs.contest_id = contests.id
left join logs on contest_logs.log_id = logs.id
  and logs.deleted_at is null
where contests.id = sqlc.arg('contest_id');

-- name: FindContestRegistrationForUser :one
select
  contest_registrations.id,
  contest_registrations.contest_id,
  contest_registrations.user_id,
  contest_registrations.language_codes,
  contest_registrations.created_at,
  contest_registrations.updated_at,
  users.display_name as user_display_name
from contest_registrations
inner join contests on contests.id = contest_registrations.contest_id
inner join users on users.id = contest_registrations.user_id
where contest_registrations.user_id = sqlc.arg(user_id)
  and contest_registrations.contest_id = sqlc.arg(contest_id)
  and contest_registrations.deleted_at is null;

-- name: FindContestRegistrationWithContestForUser :one
select
  contest_registrations.id,
  contest_registrations.contest_id,
  contest_registrations.user_id,
  contest_registrations.language_codes,
  contest_registrations.created_at,
  contest_registrations.updated_at,
  users.display_name as user_display_name,
  contests.language_code_allow_list,
  contests.activity_type_id_allow_list,
  contests.contest_start,
  contests.contest_end,
  contests.registration_end,
  contests.title,
  contests.description,
  contests.private,
  contests.official,
  contests.owner_user_id,
  case
    when owner_users.id is null or owner_users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
    else owner_users.display_name
  end::varchar as owner_user_display_name
from contest_registrations
inner join contests on contests.id = contest_registrations.contest_id
inner join users on users.id = contest_registrations.user_id
left join users as owner_users on owner_users.id = contests.owner_user_id
where contest_registrations.user_id = sqlc.arg(user_id)
  and contest_registrations.contest_id = sqlc.arg(contest_id)
  and contest_registrations.deleted_at is null;

-- name: ListOngoingContestRegistrations :many
select
  contest_registrations.id,
  contest_registrations.contest_id,
  contest_registrations.user_id,
  contest_registrations.language_codes,
  users.display_name as user_display_name,
  contests.deleted_at,
  contests.language_code_allow_list,
  contests.activity_type_id_allow_list,
  contests.registration_end,
  contests.contest_start,
  contests.contest_end,
  contests.private,
  contests.official,
  contests.title,
  contests.description,
  contests.owner_user_id,
  case
    when owner_users.id is null or owner_users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
    else owner_users.display_name
  end::varchar as owner_user_display_name
from contest_registrations
inner join contests on contests.id = contest_registrations.contest_id
inner join users on users.id = contest_registrations.user_id
left join users as owner_users on owner_users.id = contests.owner_user_id
where contest_registrations.user_id = sqlc.arg(user_id)
  and contests.contest_start <= sqlc.arg(latest_started_contest_start)
  and contests.contest_end >= sqlc.arg(earliest_unfinished_contest_end)
  and contest_registrations.deleted_at is null
order by contests.contest_start, contest_registrations.id;

-- name: UpsertContestRegistration :exec
insert into contest_registrations (
  id,
  contest_id,
  user_id,
  language_codes,
  created_at,
  updated_at
) values (
  sqlc.arg(id),
  sqlc.arg(contest_id),
  sqlc.arg(user_id),
  sqlc.arg(language_codes),
  sqlc.arg(created_at),
  sqlc.arg(updated_at)
) on conflict (tenant, id) do update set
  language_codes = sqlc.arg(language_codes),
  updated_at = sqlc.arg(updated_at);

-- name: PreviewRegistrationWithdrawals :one
with withdrawals as (
  select
    contest_logs.log_id,
    coalesce(contest_logs.computed_score, contest_logs.score)::float8 as points,
    sha256(convert_to(jsonb_build_array(
      contest_logs.log_id, logs.language_code, contest_logs.log_activity_id,
      contest_logs.amount, contest_logs.unit_key, contest_logs.duration_seconds,
      coalesce(contest_logs.computed_score, contest_logs.score), contest_logs.tags,
      case
        when contest_logs.corrected_at is null then logs.description
        else contest_logs.corrected_description
      end
    )::text, 'UTF8')) as entry
  from contest_logs
  inner join logs on logs.id = contest_logs.log_id
  where contest_logs.contest_id = sqlc.arg(contest_id)
    and logs.user_id = sqlc.arg(user_id)
    and logs.language_code = any(sqlc.arg(language_codes)::varchar[])
    and logs.deleted_at is null
)
select
  count(*) as log_count,
  coalesce(round(sum(points) * 10000) / 10000, 0)::float8 as score,
  encode(sha256(convert_to(jsonb_build_array(
    sqlc.arg(contest_id)::uuid, sqlc.arg(user_id)::uuid, sqlc.arg(registration_id)::uuid,
    sqlc.arg(current_languages)::varchar[], sqlc.arg(proposed_languages)::varchar[],
    string_agg(entry, ''::bytea order by log_id)
  )::text, 'UTF8')), 'hex')::text as revision
from withdrawals;

-- name: DetachContestLogsForLanguages :many
with detached as (
  delete from contest_logs
  where contest_id = sqlc.arg(contest_id)
    and log_id in (
      select logs.id
      from logs
      where logs.user_id = sqlc.arg(user_id)
        and logs.language_code = any(sqlc.arg(language_codes)::varchar[])
        and logs.deleted_at is null
    )
  returning log_id
)
select log_id
from detached
order by log_id;

-- name: ListYearlyContestRegistrations :many
with matches as materialized (
  select
    contest_registrations.id,
    contest_registrations.contest_id,
    contest_registrations.user_id,
    contest_registrations.language_codes,
    contest_registrations.created_at,
    users.display_name as user_display_name,
    contests.language_code_allow_list,
    contests.activity_type_id_allow_list,
    contests.registration_end,
    contests.contest_start,
    contests.contest_end,
    contests.private,
    contests.official,
    contests.title,
    contests.description,
    contests.owner_user_id
  from contest_registrations
  inner join contests
    on contests.id = contest_registrations.contest_id
  inner join users
    on users.id = contest_registrations.user_id
  where
    user_id = sqlc.arg('user_id')
    and (contests.private != true or sqlc.arg('include_private')::boolean)
    and extract(year from contests.contest_start) = sqlc.arg('year')::integer
    and contest_registrations.deleted_at is null
), page as (
  select
    matches.id,
    matches.contest_id,
    matches.user_id,
    matches.language_codes,
    matches.created_at,
    matches.user_display_name,
    matches.language_code_allow_list,
    matches.activity_type_id_allow_list,
    matches.registration_end,
    matches.contest_start,
    matches.contest_end,
    matches.private,
    matches.official,
    matches.title,
    matches.description,
    matches.owner_user_id,
    case
      when owner_users.id is null or owner_users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
      else owner_users.display_name
    end::varchar as owner_user_display_name
  from matches
  left join users as owner_users
    on owner_users.id = matches.owner_user_id
  order by matches.created_at asc, matches.id
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
), total as (
  select count(*) as total_size
  from matches
)
select
  page.id,
  page.contest_id,
  page.user_id,
  page.language_codes,
  page.user_display_name,
  page.language_code_allow_list,
  page.activity_type_id_allow_list,
  page.registration_end,
  page.contest_start,
  page.contest_end,
  page.private,
  page.official,
  page.title,
  page.description,
  page.owner_user_id,
  page.owner_user_display_name,
  total.total_size
from total
left join page on true
order by page.created_at asc, page.id;

-- name: ListMyContestRegistrations :many
with matches as materialized (
  select
    contest_registrations.id,
    contest_registrations.contest_id,
    contest_registrations.user_id,
    contest_registrations.language_codes,
    users.display_name as user_display_name,
    contests.language_code_allow_list,
    contests.activity_type_id_allow_list,
    contests.registration_end,
    contests.contest_start,
    contests.contest_end,
    contests.private,
    contests.official,
    contests.title,
    contests.description,
    contests.owner_user_id
  from contest_registrations
  inner join contests
    on contests.id = contest_registrations.contest_id
  inner join users
    on users.id = contest_registrations.user_id
  where
    contest_registrations.user_id = sqlc.arg(user_id)
    and contest_registrations.deleted_at is null
), page as (
  select
    matches.id,
    matches.contest_id,
    matches.user_id,
    matches.language_codes,
    matches.user_display_name,
    matches.language_code_allow_list,
    matches.activity_type_id_allow_list,
    matches.registration_end,
    matches.contest_start,
    matches.contest_end,
    matches.private,
    matches.official,
    matches.title,
    matches.description,
    matches.owner_user_id,
    case
      when owner_users.id is null or owner_users.deleted_at is not null then sqlc.arg(deleted_organizer_name)::varchar
      else owner_users.display_name
    end::varchar as owner_user_display_name
  from matches
  left join users as owner_users
    on owner_users.id = matches.owner_user_id
  order by matches.contest_start desc, matches.id
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
), total as (
  select count(*) as total_size
  from matches
)
select
  page.id,
  page.contest_id,
  page.user_id,
  page.language_codes,
  page.user_display_name,
  page.language_code_allow_list,
  page.activity_type_id_allow_list,
  page.registration_end,
  page.contest_start,
  page.contest_end,
  page.private,
  page.official,
  page.title,
  page.description,
  page.owner_user_id,
  page.owner_user_display_name,
  total.total_size
from total
left join page on true
order by page.contest_start desc, page.id;

-- name: ListUserContestsParticipating :many
with matches as materialized (
  select
    contests.id,
    contests.title,
    contests.official,
    contests.private,
    contests.contest_start,
    contests.contest_end,
    contest_registrations.language_codes
  from contest_registrations
  inner join contests
    on contests.id = contest_registrations.contest_id
  where
    contest_registrations.user_id = sqlc.arg(user_id)
    and contest_registrations.deleted_at is null
    and contests.deleted_at is null
), page as (
  select
    matches.id,
    matches.title,
    matches.official,
    matches.private,
    matches.contest_start,
    matches.contest_end,
    matches.language_codes
  from matches
  order by matches.contest_start desc, matches.id
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
), total as (
  select
    count(*) as total_size,
    (
      select count(*)
      from contests
      where
        contests.owner_user_id = sqlc.arg(user_id)
        and contests.deleted_at is null
    ) as organizing_count
  from matches
)
select
  page.id,
  page.title,
  page.official,
  page.private,
  page.contest_start,
  page.contest_end,
  page.language_codes,
  total.total_size,
  total.organizing_count
from total
left join page on true
order by page.contest_start desc, page.id;

-- name: ListUserContestsOrganizing :many
with matches as materialized (
  select
    contests.id,
    contests.title,
    contests.official,
    contests.private,
    contests.contest_start,
    contests.contest_end
  from contests
  where
    contests.owner_user_id = sqlc.arg(user_id)
    and contests.deleted_at is null
), page as (
  select
    matches.id,
    matches.title,
    matches.official,
    matches.private,
    matches.contest_start,
    matches.contest_end
  from matches
  order by matches.contest_start desc, matches.id
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
), total as (
  select
    count(*) as total_size,
    (
      select count(*)
      from contest_registrations
      inner join contests
        on contests.id = contest_registrations.contest_id
      where
        contest_registrations.user_id = sqlc.arg(user_id)
        and contest_registrations.deleted_at is null
        and contests.deleted_at is null
    ) as participating_count
  from matches
)
select
  page.id,
  page.title,
  page.official,
  page.private,
  page.contest_start,
  page.contest_end,
  (
    select count(*)
    from contest_registrations
    where
      contest_registrations.contest_id = page.id
      and contest_registrations.deleted_at is null
  ) as registered_count,
  total.total_size,
  total.participating_count
from total
left join page on true
order by page.contest_start desc, page.id;

-- name: ListModerationParticipants :many
with scores as (
  select
    contest_logs.user_id,
    round(sum(coalesce(contest_logs.computed_score, contest_logs.score)::float8) * 10000) / 10000 as score,
    count(*) as log_count
  from contest_logs
  where contest_logs.contest_id = sqlc.arg(contest_id)
    and contest_logs.log_deleted_at is null
  group by contest_logs.user_id
), ranked as (
  select
    contest_registrations.user_id,
    users.display_name,
    contest_registrations.language_codes,
    coalesce(scores.score, 0)::float8 as score,
    coalesce(scores.log_count, 0)::bigint as log_count,
    rank() over (order by coalesce(scores.score, 0) desc) as contest_rank
  from contest_registrations
  inner join users on users.id = contest_registrations.user_id
  left join scores on scores.user_id = contest_registrations.user_id
  where contest_registrations.contest_id = sqlc.arg(contest_id)
    and contest_registrations.deleted_at is null
), matches as materialized (
  select ranked.user_id, ranked.display_name, ranked.language_codes, ranked.score, ranked.log_count, ranked.contest_rank
  from ranked
  where strpos(lower(ranked.display_name), lower(sqlc.arg(query)::text)) > 0
    and (sqlc.narg(user_id)::uuid is null or ranked.user_id = sqlc.narg(user_id)::uuid)
), page as (
  select matches.user_id, matches.display_name, matches.language_codes, matches.score, matches.log_count, matches.contest_rank
  from matches
  order by matches.score desc, matches.user_id desc
  limit sqlc.arg(page_size)
  offset sqlc.arg(start_from)
)
select
  contests.contest_end,
  page.user_id,
  page.display_name,
  page.language_codes,
  coalesce(page.score, 0)::float8 as score,
  coalesce(page.log_count, 0)::bigint as log_count,
  coalesce(page.contest_rank, 0)::bigint as contest_rank,
  (select count(*) from matches)::bigint as total_size
from contests
inner join users as organizer on organizer.id = contests.owner_user_id
left join page on true
where contests.id = sqlc.arg(contest_id)
  and contests.deleted_at is null
order by page.score desc, page.user_id desc;
