-- Sign-in rows outlive their account so that deleting an account keeps its
-- sign-in history. They are removed by the 90-day purge or with their tenant.
begin;

set local lock_timeout = '5s';

alter table sign_ins drop constraint sign_ins_account_fkey;

commit;
