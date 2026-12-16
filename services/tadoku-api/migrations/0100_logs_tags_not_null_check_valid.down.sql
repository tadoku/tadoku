-- Returns the check to the unvalidated state migration 0099 leaves it in.
begin;

set local lock_timeout = '5s';

alter table logs drop constraint logs_tags_not_null_check;
alter table logs
  add constraint logs_tags_not_null_check check (tags is not null) not valid;

commit;
