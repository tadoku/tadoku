begin;

set local lock_timeout = '5s';

alter table logs drop column app_id;

commit;
