-- Adds a copy of the log's creation time to contest_logs, so a contest's log
-- list can filter, sort and count from one covering index without joining
-- logs. It stays nullable until the application writes it on every new row and
-- a later migration fills the existing rows; logs.created_at never changes, so
-- the copy is written once, when the log joins the contest.
begin;

set local lock_timeout = '5s';

alter table contest_logs
  add column log_created_at timestamp;

commit;
