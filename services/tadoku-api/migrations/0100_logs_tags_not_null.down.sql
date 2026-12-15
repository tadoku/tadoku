-- Returns logs.tags to the state migration 0099 leaves it in: nullable, with
-- no default, and a valid check that it is set.
begin;

set local lock_timeout = '5s';

alter table logs
  add constraint logs_tags_not_null_check check (tags is not null) not valid;
alter table logs validate constraint logs_tags_not_null_check;
alter table logs alter column tags drop not null;
alter table logs alter column tags drop default;

commit;
