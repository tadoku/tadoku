begin;

set local lock_timeout = '5s';

alter table logs drop column show_app;
alter table oauth_grants drop column allow_log_attribution;
alter table oauth_apps drop column published;

commit;
