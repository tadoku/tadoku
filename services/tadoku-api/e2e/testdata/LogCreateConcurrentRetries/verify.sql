select 'logs' as kind, count(*) as count from logs
union all
select 'contest_logs', count(*) from contest_logs
union all
select 'log_tags', count(*) from log_tags
union all
select 'contest_events', count(*) from contest_events
order by 1;
