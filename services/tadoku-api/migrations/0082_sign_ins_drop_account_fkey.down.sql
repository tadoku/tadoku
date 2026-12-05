-- Validation fails, and the migration is left dirty, while sign-ins of deleted
-- accounts remain. Wait for the 90-day purge to remove them before rolling back
-- rather than deleting that history; see docs/docs/operations/migration-recovery.md.
begin;

set local lock_timeout = '5s';

alter table sign_ins
  add constraint sign_ins_account_fkey foreign key (tenant, user_id)
    references accounts (tenant, user_id) on delete cascade not valid;

alter table sign_ins validate constraint sign_ins_account_fkey;

commit;
