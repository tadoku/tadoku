-- Restores migration 0076's leaderboard_versions_from_contest_logs, which
-- watches only the contest, log and score.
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
  elsif (old.contest_id, old.log_id, coalesce(old.computed_score, old.score))
    is distinct from (new.contest_id, new.log_id, coalesce(new.computed_score, new.score)) then
    perform raise_leaderboard_versions(new.tenant, array['contest:' || old.contest_id, 'contest:' || new.contest_id]);
  end if;
  return null;
end;
$$;

commit;
