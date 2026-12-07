select 'jobs' as kind, count(*)::text as count from jobs
union all
select 'leaderboard version ' || board, version::text from leaderboard_versions
order by 1;
