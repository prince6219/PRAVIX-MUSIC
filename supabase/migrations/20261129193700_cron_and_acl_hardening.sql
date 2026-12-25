-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0016: ACL HARDENING & VAULT-AUTHENTICATED CRON
-- ==============================================================================
-- Hardens function/table EXECUTE & DML privileges against anon/authenticated
-- abuse and installs the 1-minute Discord queue cron using pg_cron, pg_net,
-- and Supabase Vault (DISCORD_CRON_SECRET).
-- Historical migrations 0001-0015 remain untouched.

-- 1. Fix display_names table grants (0003 intended authenticated SELECT/INSERT/UPDATE only)
revoke all on public.display_names from public, anon, authenticated;
grant select, insert, update on public.display_names to authenticated;

-- 2. Lock internal activity-monitoring & queue helpers
revoke all on function public._enqueue_pravix_activity(
  text, text, uuid, text, text, text, text, text, text, text, text, text, integer, jsonb, jsonb
) from public, anon, authenticated;

revoke all on function public.reclaim_stale_notification_jobs() from public, anon, authenticated;
grant execute on function public.reclaim_stale_notification_jobs() to service_role;

-- 3. Lock internal room & trigger helpers (only room_* client RPCs and triggers call these)
revoke all on function public.room_now_ms() from public, anon, authenticated;
revoke all on function public.room_member_name(uuid) from public, anon, authenticated;
revoke all on function public.room_state(uuid) from public, anon, authenticated;
revoke all on function public.room_note(uuid, text) from public, anon, authenticated;
revoke all on function public.room_broadcast(uuid) from public, anon, authenticated;
revoke all on function public.room_drop(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.room_drop_away(uuid) from public, anon, authenticated;
revoke all on function public.room_song_ok(jsonb) from public, anon, authenticated;
revoke all on function public.display_name_to_rooms() from public, anon, authenticated;

-- 4. Retain authenticated access on client-facing Room RPCs (revoke public & anon)
revoke all on function public.room_clock() from public, anon;
revoke all on function public.room_create() from public, anon;
revoke all on function public.room_join(text) from public, anon;
revoke all on function public.room_leave(uuid) from public, anon;
revoke all on function public.room_ping(uuid) from public, anon;
revoke all on function public.room_update(uuid, bigint, jsonb, bigint, boolean, jsonb, boolean, text) from public, anon;
revoke all on function public.room_set_host_only(uuid, boolean) from public, anon;
revoke all on function public.room_make_host(uuid, uuid) from public, anon;
revoke all on function public.room_remove(uuid, uuid) from public, anon;
revoke all on function public.room_topic_ok(text) from public, anon;

grant execute on function public.room_clock() to authenticated;
grant execute on function public.room_create() to authenticated;
grant execute on function public.room_join(text) to authenticated;
grant execute on function public.room_leave(uuid) to authenticated;
grant execute on function public.room_ping(uuid) to authenticated;
grant execute on function public.room_update(uuid, bigint, jsonb, bigint, boolean, jsonb, boolean, text) to authenticated;
grant execute on function public.room_set_host_only(uuid, boolean) to authenticated;
grant execute on function public.room_make_host(uuid, uuid) to authenticated;
grant execute on function public.room_remove(uuid, uuid) to authenticated;
grant execute on function public.room_topic_ok(text) to authenticated;

-- 5. Lock is_pravix_admin_strict() and Admin RPCs (revoke anon; internal strict check remains)
revoke all on function public.is_pravix_admin_strict() from public, anon;
grant execute on function public.is_pravix_admin_strict() to authenticated, service_role;

revoke all on function public.admin_list_users_full() from public, anon;
grant execute on function public.admin_list_users_full() to authenticated;

revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;

revoke all on function public.admin_get_activity_monitoring(integer, integer, text, text, text, boolean, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.admin_get_activity_monitoring(integer, integer, text, text, text, boolean, timestamptz, timestamptz, text) to authenticated;

revoke all on function public.admin_set_user_entitlement(uuid, text, boolean, boolean, text) from public, anon;
grant execute on function public.admin_set_user_entitlement(uuid, text, boolean, boolean, text) to authenticated;

revoke all on function public.admin_set_user_xp(uuid, bigint) from public, anon;
grant execute on function public.admin_set_user_xp(uuid, bigint) to authenticated;

-- 6. Idempotent Vault-authenticated 1-minute Discord queue cron (fails clearly if prerequisites missing)
do $$
declare
  v_has_cron boolean;
  v_has_net boolean;
  v_has_vault boolean;
  v_has_secret boolean := false;
begin
  select exists (select 1 from pg_extension where extname = 'pg_cron') into v_has_cron;
  select exists (select 1 from pg_extension where extname = 'pg_net') into v_has_net;
  select exists (select 1 from pg_extension where extname = 'supabase_vault') into v_has_vault;

  if not v_has_cron or not v_has_net or not v_has_vault then
    raise exception 'Pravix Discord cron worker requires pg_cron, pg_net, and supabase_vault extensions (pg_cron=%, pg_net=%, supabase_vault=%).',
      v_has_cron, v_has_net, v_has_vault;
  end if;

  select exists (
    select 1 from vault.decrypted_secrets where name = 'DISCORD_CRON_SECRET'
  ) into v_has_secret;

  if not v_has_secret then
    raise exception 'Required Vault secret DISCORD_CRON_SECRET is missing. Create it via vault.create_secret before applying 0016.';
  end if;

  perform cron.unschedule('pravix-discord-queue-worker')
  where exists (select 1 from cron.job where jobname = 'pravix-discord-queue-worker');

  perform cron.schedule(
    'pravix-discord-queue-worker',
    '* * * * *',
    $cron$
    select net.http_post(
      url := 'https://ioerubicihgnipqqiycn.supabase.co/functions/v1/discord-activity',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', coalesce((
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'DISCORD_CRON_SECRET'
          limit 1
        ), '')
      ),
      body := '{"action":"process_queue"}'::jsonb
    );
    $cron$
  );
end $$;
