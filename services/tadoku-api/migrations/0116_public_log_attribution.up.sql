-- An owner publishes the app and a learner agrees to public credit for that
-- connection. Record the decision on each new log so neither later consent
-- nor revocation changes the visibility of earlier submissions.
begin;

set local lock_timeout = '5s';

alter table oauth_apps add column published boolean not null default false;
alter table oauth_grants add column allow_log_attribution boolean not null default false;
alter table logs add column show_app boolean not null default false;

commit;
