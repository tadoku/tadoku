-- Validation fails while sign-in rows of deleted accounts remain; remove them
-- or wait for the 90-day purge before rolling back.
begin;

set local lock_timeout = '5s';

alter table sign_ins
  add constraint sign_ins_account_fkey foreign key (tenant, user_id)
    references accounts (tenant, user_id) on delete cascade not valid;

alter table sign_ins validate constraint sign_ins_account_fkey;

commit;
