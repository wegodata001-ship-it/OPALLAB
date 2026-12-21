-- READ ONLY. Expected after lockdown: rls_enabled = public_tables, every anon_* / authenticated_* = 0,
-- default_acl_mentions_anon = 0, owner_is_postgres = public_tables.
-- Run: npx supabase db query --remote=<ref> --read-only --output-format json -f scripts/security/verify-lockdown.sql
WITH t AS (
  SELECT c.oid, c.relrowsecurity, pg_get_userbyid(c.relowner) AS owner
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
)
SELECT json_build_object(
  'public_tables', (SELECT count(*) FROM t),
  'rls_enabled', (SELECT count(*) FROM t WHERE relrowsecurity),
  'owner_is_postgres', (SELECT count(*) FROM t WHERE owner = 'postgres'),
  'anon_any_privilege', (SELECT count(*) FROM t WHERE has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'authenticated_any_privilege', (SELECT count(*) FROM t WHERE has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'default_acl_mentions_anon', (SELECT count(*) FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
                                WHERE n.nspname = 'public' AND pg_get_userbyid(d.defaclrole) = 'postgres'
                                  AND d.defaclacl::text ~ '(anon|authenticated)=')
) AS lockdown;
