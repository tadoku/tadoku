-- Add mutable tables here as their slices gain tests. Leave migration-seeded
-- reference tables and schema_migrations untouched; do not use cascade.
-- contests needs delete because PostgreSQL rejects truncate while the preserved
-- scoring_rule_sets table has a foreign key to it, even when no row references it.
-- Temporary exception to the no-discovery rule: the OAuth tables reference
-- accounts and logs reference oauth_apps, so they join this truncate only once
-- their migration has created them. Make them static entries when the OAuth
-- token endpoint lands.
do $$
begin
  execute 'truncate table public.access_tokens, public.announcements, public.contest_events, public.contest_logs,
    public.contest_registrations, public.accounts, public.sessions, public.recovery_tokens, public.sign_ins,
    public.jobs, public.leaderboard_versions, public.log_tags, public.logs,
    public.moderation_audit_log, public.pages, public.pages_content, public.permission_relationships,
    public.posts, public.posts_content'
    || case when to_regclass('public.oauth_apps') is null then '' else ', public.oauth_apps, public.oauth_grants,
    public.oauth_tokens, public.oauth_authorization_codes, public.oauth_device_codes' end
    || ' restart identity';
end
$$;

-- emails needs delete because email_contents has a foreign key to it; the
-- foreign key's on delete cascade clears email_contents.
delete from public.emails;

delete from public.users;

-- Test tenants registered by seeds; deleting them cascades to their tenant_overrides rows.
delete from public.tenants where kind = 'test';

-- Restore scoring seed data on every reset. Logs must be cleared first because
-- their provenance references scoring rule sets.
update public.contests set scoring_rule_set_id = null where scoring_rule_set_id is not null;
delete from public.platform_scoring_config;
delete from public.scoring_rules;
delete from public.scoring_rule_sets;
delete from public.contests;

insert into public.scoring_rule_sets
select * from public.tadoku_test_scoring_rule_sets_baseline;

insert into public.scoring_rules
select * from public.tadoku_test_scoring_rules_baseline;

insert into public.platform_scoring_config
select * from public.tadoku_test_platform_scoring_config_baseline;

-- Restore mutable language reference data while retaining every seeded
-- language needed by the migration-seeded scoring-rule foreign keys.
delete from public.languages
where code not in (select code from public.tadoku_test_language_baseline);

insert into public.languages (code, name)
select code, name from public.tadoku_test_language_baseline
on conflict (code) do update set name = excluded.name;
