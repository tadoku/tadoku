select 'logs' as kind, count(*)::text as count from logs
union all
select 'contest_logs', count(*)::text from contest_logs
union all
select 'log_tags', count(*)::text from log_tags
union all
select 'contest_events', count(*)::text from contest_events
union all
select 'jobs', count(*)::text from jobs
union all
select 'leaderboard version ' || board, version::text from leaderboard_versions
order by 1;
