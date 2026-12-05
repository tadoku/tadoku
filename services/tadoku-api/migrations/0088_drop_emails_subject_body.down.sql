-- Re-adds emails.subject and emails.body as empty text, as E3 and later code
-- expects. Their former values are not restored.
begin;

set local lock_timeout = '5s';

alter table emails
  add column subject text not null default '',
  add column body text not null default '';

commit;
