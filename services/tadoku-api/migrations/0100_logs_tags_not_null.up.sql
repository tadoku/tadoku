-- Makes logs.tags not null with an empty array as its default. The valid check
-- from migration 0099 proves no row is null, so set not null skips the table
-- scan; the check is then redundant and dropped.
begin;

set local lock_timeout = '5s';

alter table logs alter column tags set default '{}';
alter table logs alter column tags set not null;
alter table logs drop constraint logs_tags_not_null_check;

commit;
