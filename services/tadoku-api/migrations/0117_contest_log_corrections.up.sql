begin;

set local lock_timeout = '5s';

-- Until corrected_at is set, the contest inherits the profile description.
-- After a correction, a null description means the editor cleared it.
alter table contest_logs
  add column corrected_at timestamptz,
  add column corrected_description varchar(255),
  add constraint contest_logs_correction_has_timestamp
    check (corrected_description is null or corrected_at is not null) not valid;

commit;
