-- Fails if an amount-only row has been written without a modifier.
begin;

set local lock_timeout = '5s';

alter table logs drop constraint logs_has_tracking_data;
alter table logs
  add constraint logs_has_tracking_data check (
    duration_seconds is not null
    or (amount is not null and unit_key is not null and modifier is not null)
  );

alter table contest_logs drop constraint contest_logs_has_tracking_data;
alter table contest_logs
  add constraint contest_logs_has_tracking_data check (
    duration_seconds is not null
    or (amount is not null and unit_key is not null and modifier is not null)
  );

commit;
