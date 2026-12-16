-- The unfiltered contest board will read the owner and deletion time from
-- contest_logs instead of joining logs, so a change to either must raise the
-- contest's version, as a change to the contest, log or score already does.
-- Only the watched columns change; the function keeps its owner, privileges
-- and triggers.
begin;

set local lock_timeout = '5s';

select set_config('search_path', format('%I, pg_temp', current_schema()), true);

create or replace function leaderboard_versions_from_contest_logs()
  returns trigger
  language plpgsql
  security definer
  set search_path from current
as
$$
begin
  if tg_op = 'INSERT' then
    perform raise_leaderboard_versions(new.tenant, array['contest:' || new.contest_id]);
  elsif tg_op = 'DELETE' then
    perform raise_leaderboard_versions(old.tenant, array['contest:' || old.contest_id]);
  elsif (old.contest_id, old.log_id, coalesce(old.computed_score, old.score), old.user_id, old.log_deleted_at)
    is distinct from (new.contest_id, new.log_id, coalesce(new.computed_score, new.score), new.user_id, new.log_deleted_at) then
    perform raise_leaderboard_versions(new.tenant, array['contest:' || old.contest_id, 'contest:' || new.contest_id]);
  end if;
  return null;
end;
$$;

commit;
