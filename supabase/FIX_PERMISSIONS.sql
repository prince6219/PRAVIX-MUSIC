-- ==============================================================================
-- PRAVIX MUSIX AI - FIX SUPABASE SCHEMA PERMISSIONS (42501 permission denied)
-- ==============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> + New query -> Run.

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
grant execute on all functions in schema public to anon, authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public
  grant execute on functions to anon, authenticated;
