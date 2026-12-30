begin;

set local lock_timeout = '5s';

alter table contest_logs
  drop column corrected_description,
  drop column corrected_at;

commit;
