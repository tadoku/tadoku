begin;

set local lock_timeout = '5s';

alter table emails
  alter column subject drop default,
  alter column body drop default;

drop table email_contents;

commit;
