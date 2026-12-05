begin;

set local lock_timeout = '5s';

alter table moderation_audit_log drop column target_user_id;

commit;
