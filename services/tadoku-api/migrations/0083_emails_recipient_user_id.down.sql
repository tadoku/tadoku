-- Drops emails.recipient_user_id.
begin;

set local lock_timeout = '5s';

alter table emails drop column recipient_user_id;

commit;
