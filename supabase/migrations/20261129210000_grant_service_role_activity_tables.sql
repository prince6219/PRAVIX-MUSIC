-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION: GRANT SERVICE_ROLE ACCESS TO ACTIVITY & QUEUE TABLES
-- ==============================================================================
-- Root-cause fix: On Supabase Postgres 17, tables created in 0015 did not grant
-- DML privileges to service_role, causing discord-activity's adminClient to
-- receive HTTP 403 (SQLSTATE 42501: permission denied for table) when reading
-- pravix_discord_settings / pravix_notification_queue or claiming/updating jobs.

grant select, insert, update, delete on public.pravix_activity_events to service_role;
grant select, insert, update, delete on public.pravix_notification_queue to service_role;
grant select, insert, update, delete on public.pravix_discord_settings to service_role;
