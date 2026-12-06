-- Drops emails.subject and emails.body. Rendered content lives in
-- email_contents (migration 0080); from E3 on, no deployed code reads or writes
-- these columns.
begin;

set local lock_timeout = '5s';

alter table emails
  drop column subject,
  drop column body;

commit;
