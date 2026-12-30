begin;

set local lock_timeout = '5s';

alter table contest_logs
  drop constraint contest_logs_correction_has_timestamp,
  add constraint contest_logs_correction_has_timestamp
    check (corrected_description is null or corrected_at is not null) not valid;

commit;
