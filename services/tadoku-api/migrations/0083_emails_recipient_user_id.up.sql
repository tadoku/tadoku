-- Adds the user an email was written to, so a read can name its recipient after
-- the address changes hands. Nullable without a default, so the change is
-- metadata-only and deployed inserts, which name their columns, leave it null.
-- There is no foreign key: the email row outlives the deleted account.
begin;

set local lock_timeout = '5s';

alter table emails add column recipient_user_id uuid;

commit;
