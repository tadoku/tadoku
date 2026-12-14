-- Perf lab additions to queryclimb's dataset: the API's runtime grants, and session tokens the k6 script can derive
-- from a seeded user's ID (tools/perf/lab/classes.js sessionCookie). The default privileges carry the grants to the
-- tables and sequences a candidate's own migrations create.
grant usage on schema public to tadoku;
grant select, insert, update, delete on all tables in schema public to tadoku;
grant usage, select on all sequences in schema public to tadoku;
alter default privileges for role tadoku_owner in schema public grant select, insert, update, delete on tables to tadoku;
alter default privileges for role tadoku_owner in schema public grant usage, select on sequences to tadoku;

update sessions
set token_hash = encode(sha256(translate(rtrim(encode(sha256(('lab-session-' || user_id)::bytea), 'base64'), '='),
  '+/', '-_')::bytea), 'hex')
where tenant = 'tadoku/prod';
