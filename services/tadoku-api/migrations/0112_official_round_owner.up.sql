-- A new official round takes the owner of the tenant's latest official round.
-- The job fails when there is no such round or when the insert fails.
create or replace function create_official_contest(contest_start date, contest_end date, contest_number int)
  returns uuid
  language plpgsql
as
$$
declare
  owner_id uuid;
  owner_display_name varchar(255);
  registration_end date := (contest_end - interval '1 week')::date;
  title varchar(255) := format('%s Round %s', extract(year from contest_start)::int, contest_number);
  result_id uuid;
begin
  if contest_start >= contest_end then
    raise exception 'contest_start (%) must be before contest_end (%)', contest_start, contest_end;
  end if;

  if contest_number < 1 then
    raise exception 'contest_number (%) must be a positive integer', contest_number;
  end if;

  -- The job's role bypasses row security, so the tenant is filtered here.
  select contests.owner_user_id, contests.owner_user_display_name
  into owner_id, owner_display_name
  from contests
  where contests.tenant = current_setting('tadoku.tenant')
    and contests.official
    and contests.deleted_at is null
  order by contests.contest_start desc, contests.created_at desc
  limit 1;

  if not found then
    raise exception 'no earlier official round in tenant % to take the owner from', current_setting('tadoku.tenant');
  end if;

  insert into contests (
    owner_user_id, owner_user_display_name, private,
    contest_start, contest_end, registration_end,
    title, activity_type_id_allow_list, official
  )
  values (
    owner_id, owner_display_name, false,
    contest_start, contest_end, registration_end,
    title, array[1, 2], true
  )
  returning id into result_id;

  return result_id;
end;
$$;
