begin;

set local lock_timeout = '5s';

alter table logs drop constraint logs_tags_not_null_check;

commit;
