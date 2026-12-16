-- Refreshes the planner statistics of the two tables the filtered leaderboards
-- read, after migrations 0098 and 0102 rewrote their tags and copies, so the
-- planner costs the indexes from migrations 0108 and 0109 on current values.
begin;

set local lock_timeout = '5s';

analyze contest_logs;
analyze logs;

commit;
