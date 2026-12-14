begin;

set local lock_timeout = '5s';

drop table oauth_device_codes, oauth_authorization_codes, oauth_tokens, oauth_grants, oauth_apps;

commit;
