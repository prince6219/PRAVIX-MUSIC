-- Pravix Music: Global Activity Monitoring + 8-Channel Discord Queue Migration
-- Preserves all historical audit records even after user deletion.

-- 1. Activity Events Table (no cascading FK to auth.users so history survives deletion)
create table if not exists public.pravix_activity_events (
  id uuid primary key default gen_random_uuid(),
  event_id text unique not null,
  event_type text not null check (
    event_type in (
      'ACCOUNT_CREATED',
      'LOGIN',
      'LOGOUT',
      'SONG_PLAY',
      'VIP_ACTIVATED',
      'VIP_DEACTIVATED',
      'ACCOUNT_DELETED',
      'SYSTEM_ALERTS'
    )
  ),
  user_id uuid,
  email text,
  username text,
  platform text not null default 'Windows',
  device_name text,
  device_id text,
  windows_username text,
  pc_hostname text,
  song_title text,
  artist text,
  duration_sec integer,
  vip_details jsonb,
  event_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_pravix_activity_event_type on public.pravix_activity_events (event_type);
create index if not exists idx_pravix_activity_user_id on public.pravix_activity_events (user_id);
create index if not exists idx_pravix_activity_email on public.pravix_activity_events (email);
create index if not exists idx_pravix_activity_created_at on public.pravix_activity_events (created_at desc);
create index if not exists idx_pravix_activity_platform on public.pravix_activity_events (platform);

alter table public.pravix_activity_events enable row level security;

drop policy if exists "Only admin reads pravix_activity_events" on public.pravix_activity_events;
create policy "Only admin reads pravix_activity_events"
  on public.pravix_activity_events for select
  using (public.is_pravix_admin_strict());

-- 2. Notification Delivery Queue
create table if not exists public.pravix_notification_queue (
  id uuid primary key default gen_random_uuid(),
  activity_event_id uuid not null references public.pravix_activity_events(id) on delete cascade,
  event_id text not null,
  event_type text not null,
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'delivered', 'failed', 'skipped')
  ),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  unique (activity_event_id, event_type)
);

alter table public.pravix_notification_queue
  add column if not exists locked_at timestamptz;

create index if not exists idx_pravix_notif_queue_status_next on public.pravix_notification_queue (status, next_attempt_at);
create index if not exists idx_pravix_notif_queue_event_type on public.pravix_notification_queue (event_type);
create index if not exists idx_pravix_notif_queue_created_at on public.pravix_notification_queue (created_at desc);

alter table public.pravix_notification_queue enable row level security;

drop policy if exists "Only admin reads pravix_notification_queue" on public.pravix_notification_queue;
create policy "Only admin reads pravix_notification_queue"
  on public.pravix_notification_queue for select
  using (public.is_pravix_admin_strict());

-- 3. Discord Notification Settings (per-event toggles, zero secrets stored in DB)
create table if not exists public.pravix_discord_settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default true,
  enabled_events jsonb not null default '{
    "ACCOUNT_CREATED": true,
    "LOGIN": true,
    "LOGOUT": true,
    "SONG_PLAY": true,
    "VIP_ACTIVATED": true,
    "VIP_DEACTIVATED": true,
    "ACCOUNT_DELETED": true,
    "SYSTEM_ALERTS": true
  }'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.pravix_discord_settings (id) values (1) on conflict (id) do nothing;

alter table public.pravix_discord_settings enable row level security;

drop policy if exists "Only admin reads discord settings" on public.pravix_discord_settings;
create policy "Only admin reads discord settings"
  on public.pravix_discord_settings for select
  using (public.is_pravix_admin_strict());

drop policy if exists "Only admin updates discord settings" on public.pravix_discord_settings;
create policy "Only admin updates discord settings"
  on public.pravix_discord_settings for update
  using (public.is_pravix_admin_strict())
  with check (public.is_pravix_admin_strict());

-- 4. Internal helper to insert activity event + enqueue notification
create or replace function public._enqueue_pravix_activity(
  p_event_id text,
  p_event_type text,
  p_user_id uuid,
  p_email text,
  p_username text,
  p_platform text,
  p_device_name text default null,
  p_device_id text default null,
  p_windows_username text default null,
  p_pc_hostname text default null,
  p_song_title text default null,
  p_artist text default null,
  p_duration_sec integer default null,
  p_vip_details jsonb default null,
  p_event_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_row_id uuid;
  v_global_enabled boolean := true;
  v_ev_enabled boolean := true;
  v_settings jsonb;
begin
  insert into public.pravix_activity_events (
    event_id, event_type, user_id, email, username, platform,
    device_name, device_id, windows_username, pc_hostname,
    song_title, artist, duration_sec, vip_details, event_metadata
  ) values (
    p_event_id, p_event_type, p_user_id, p_email, p_username, coalesce(nullif(trim(p_platform), ''), 'Windows'),
    p_device_name, p_device_id, p_windows_username, p_pc_hostname,
    p_song_title, p_artist, p_duration_sec, p_vip_details, coalesce(p_event_metadata, '{}'::jsonb)
  )
  on conflict (event_id) do nothing
  returning id into v_row_id;

  if v_row_id is null then
    select id into v_row_id from public.pravix_activity_events where event_id = p_event_id limit 1;
    return v_row_id;
  end if;

  select enabled, enabled_events
    into v_global_enabled, v_settings
    from public.pravix_discord_settings
   where id = 1;

  if v_settings is not null and (v_settings ? p_event_type) then
    v_ev_enabled := coalesce((v_settings->>p_event_type)::boolean, true);
  end if;

  insert into public.pravix_notification_queue (
    activity_event_id, event_id, event_type, status
  ) values (
    v_row_id,
    p_event_id,
    p_event_type,
    case when coalesce(v_global_enabled, true) and coalesce(v_ev_enabled, true) then 'pending' else 'skipped' end
  )
  on conflict (activity_event_id, event_type) do nothing;

  return v_row_id;
end;
$$;

revoke all on function public._enqueue_pravix_activity(
  text, text, uuid, text, text, text, text, text, text, text, text, text, integer, jsonb, jsonb
) from public;

-- 5. Client-facing validated RPC for authenticated users (LOGIN, LOGOUT, ACCOUNT_CREATED, SONG_PLAY)
create or replace function public.record_activity_event(
  p_event_id text,
  p_event_type text,
  p_platform text default 'Windows',
  p_device_name text default null,
  p_device_id text default null,
  p_windows_username text default null,
  p_pc_hostname text default null,
  p_song_title text default null,
  p_artist text default null,
  p_duration_sec integer default null,
  p_event_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_username text;
  v_row_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_event_type not in ('ACCOUNT_CREATED', 'LOGIN', 'LOGOUT', 'SONG_PLAY') then
    raise exception 'Event type % must be recorded by trusted server workflow', p_event_type;
  end if;

  select
    u.email::text,
    coalesce(d.name, p.username, u.raw_user_meta_data->>'username', split_part(coalesce(u.email, ''), '@', 1))::text
  into v_email, v_username
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.display_names d on d.user_id = u.id
  where u.id = v_uid;

  v_row_id := public._enqueue_pravix_activity(
    p_event_id,
    p_event_type,
    v_uid,
    v_email,
    v_username,
    p_platform,
    p_device_name,
    p_device_id,
    p_windows_username,
    p_pc_hostname,
    p_song_title,
    p_artist,
    p_duration_sec,
    null,
    p_event_metadata
  );

  return jsonb_build_object('success', true, 'activity_id', v_row_id, 'event_id', p_event_id);
end;
$$;

revoke all on function public.record_activity_event(text, text, text, text, text, text, text, text, text, integer, jsonb) from public;
grant execute on function public.record_activity_event(text, text, text, text, text, text, text, text, text, integer, jsonb) to authenticated;

-- 6. Server-side paginated Admin Activity Monitoring RPC
create or replace function public.admin_get_activity_monitoring(
  p_page integer default 1,
  p_page_size integer default 25,
  p_search text default '',
  p_event_type text default 'ALL',
  p_platform text default 'ALL',
  p_vip_only boolean default false,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_sort text default 'newest'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_size integer := least(100, greatest(1, coalesce(p_page_size, 25)));
  v_offset integer := (v_page - 1) * v_size;
  v_search text := lower(trim(coalesce(p_search, '')));
  v_total bigint := 0;
  v_rows jsonb := '[]'::jsonb;
  v_stats jsonb;
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  select jsonb_build_object(
    'total_users', (select count(*) from auth.users),
    'total_logins', (select count(*) from public.pravix_activity_events where event_type = 'LOGIN'),
    'total_logouts', (select count(*) from public.pravix_activity_events where event_type = 'LOGOUT'),
    'total_songs_played', (select count(*) from public.pravix_activity_events where event_type = 'SONG_PLAY'),
    'total_account_created', (select count(*) from public.pravix_activity_events where event_type = 'ACCOUNT_CREATED'),
    'total_vip_activated', (select count(*) from public.pravix_activity_events where event_type = 'VIP_ACTIVATED'),
    'total_vip_deactivated', (select count(*) from public.pravix_activity_events where event_type = 'VIP_DEACTIVATED'),
    'total_account_deleted', (select count(*) from public.pravix_activity_events where event_type = 'ACCOUNT_DELETED'),
    'active_vip_users', (select count(*) from public.user_entitlements where active = true),
    'pending_notifications', (select count(*) from public.pravix_notification_queue where status in ('pending', 'processing')),
    'failed_notifications', (select count(*) from public.pravix_notification_queue where status = 'failed')
  ) into v_stats;

  select count(*) into v_total
  from public.pravix_activity_events e
  where (p_event_type = 'ALL' or e.event_type = p_event_type)
    and (p_platform = 'ALL' or lower(e.platform) = lower(p_platform))
    and (not p_vip_only or e.event_type in ('VIP_ACTIVATED', 'VIP_DEACTIVATED'))
    and (p_date_from is null or e.created_at >= p_date_from)
    and (p_date_to is null or e.created_at <= p_date_to)
    and (
      v_search = ''
      or lower(coalesce(e.email, '')) like '%' || v_search || '%'
      or lower(coalesce(e.username, '')) like '%' || v_search || '%'
      or lower(coalesce(e.user_id::text, '')) like '%' || v_search || '%'
      or lower(coalesce(e.windows_username, '')) like '%' || v_search || '%'
      or lower(coalesce(e.pc_hostname, '')) like '%' || v_search || '%'
      or lower(coalesce(e.device_id, '')) like '%' || v_search || '%'
      or lower(coalesce(e.song_title, '')) like '%' || v_search || '%'
    );

  if p_sort = 'oldest' then
    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_rows
    from (
      select
        e.*,
        coalesce(q.status, 'none') as delivery_status,
        q.last_error as delivery_error,
        q.attempts as delivery_attempts
      from public.pravix_activity_events e
      left join public.pravix_notification_queue q on q.activity_event_id = e.id
      where (p_event_type = 'ALL' or e.event_type = p_event_type)
        and (p_platform = 'ALL' or lower(e.platform) = lower(p_platform))
        and (not p_vip_only or e.event_type in ('VIP_ACTIVATED', 'VIP_DEACTIVATED'))
        and (p_date_from is null or e.created_at >= p_date_from)
        and (p_date_to is null or e.created_at <= p_date_to)
        and (
          v_search = ''
          or lower(coalesce(e.email, '')) like '%' || v_search || '%'
          or lower(coalesce(e.username, '')) like '%' || v_search || '%'
          or lower(coalesce(e.user_id::text, '')) like '%' || v_search || '%'
          or lower(coalesce(e.windows_username, '')) like '%' || v_search || '%'
          or lower(coalesce(e.pc_hostname, '')) like '%' || v_search || '%'
          or lower(coalesce(e.device_id, '')) like '%' || v_search || '%'
          or lower(coalesce(e.song_title, '')) like '%' || v_search || '%'
        )
      order by e.created_at asc
      limit v_size offset v_offset
    ) t;
  else
    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_rows
    from (
      select
        e.*,
        coalesce(q.status, 'none') as delivery_status,
        q.last_error as delivery_error,
        q.attempts as delivery_attempts
      from public.pravix_activity_events e
      left join public.pravix_notification_queue q on q.activity_event_id = e.id
      where (p_event_type = 'ALL' or e.event_type = p_event_type)
        and (p_platform = 'ALL' or lower(e.platform) = lower(p_platform))
        and (not p_vip_only or e.event_type in ('VIP_ACTIVATED', 'VIP_DEACTIVATED'))
        and (p_date_from is null or e.created_at >= p_date_from)
        and (p_date_to is null or e.created_at <= p_date_to)
        and (
          v_search = ''
          or lower(coalesce(e.email, '')) like '%' || v_search || '%'
          or lower(coalesce(e.username, '')) like '%' || v_search || '%'
          or lower(coalesce(e.user_id::text, '')) like '%' || v_search || '%'
          or lower(coalesce(e.windows_username, '')) like '%' || v_search || '%'
          or lower(coalesce(e.pc_hostname, '')) like '%' || v_search || '%'
          or lower(coalesce(e.device_id, '')) like '%' || v_search || '%'
          or lower(coalesce(e.song_title, '')) like '%' || v_search || '%'
        )
      order by e.created_at desc
      limit v_size offset v_offset
    ) t;
  end if;

  return jsonb_build_object(
    'stats', v_stats,
    'rows', v_rows,
    'total', v_total,
    'page', v_page,
    'page_size', v_size
  );
end;
$$;

revoke all on function public.admin_get_activity_monitoring(integer, integer, text, text, text, boolean, timestamptz, timestamptz, text) from public;
grant execute on function public.admin_get_activity_monitoring(integer, integer, text, text, text, boolean, timestamptz, timestamptz, text) to authenticated;

-- 7. Integrate VIP_ACTIVATED & VIP_DEACTIVATED into admin_set_user_entitlement (transition-only!)
drop function if exists public.admin_set_user_entitlement(uuid, text);
create or replace function public.admin_set_user_entitlement(
  p_target_user_id uuid,
  p_plan text default 'lifetime',
  p_is_lifetime boolean default true,
  p_active boolean default true,
  p_source text default 'ADMIN'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_prev_active boolean := false;
  v_prev_plan text := 'none';
  v_email text;
  v_username text;
  v_admin_email text := auth.jwt()->>'email';
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  if p_target_user_id is null then
    raise exception 'Target user_id is required';
  end if;

  select coalesce(active, false), coalesce(plan, 'none')
    into v_prev_active, v_prev_plan
    from public.user_entitlements
   where user_id = p_target_user_id;

  select
    u.email::text,
    coalesce(d.name, p.username, split_part(coalesce(u.email, ''), '@', 1))::text
  into v_email, v_username
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.display_names d on d.user_id = u.id
  where u.id = p_target_user_id;

  insert into public.user_entitlements (
    user_id, plan, is_lifetime, active, granted_at, initial_amount_inr, updated_at
  ) values (
    p_target_user_id,
    coalesce(p_plan, 'lifetime'),
    coalesce(p_is_lifetime, true),
    coalesce(p_active, true),
    now(),
    case when coalesce(p_active, true) then 149 else 0 end,
    now()
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    is_lifetime = excluded.is_lifetime,
    active = excluded.active,
    updated_at = now();

  update public.listening_leaderboard
     set is_premium = coalesce(p_active, true),
         updated_at = now()
   where user_id = p_target_user_id;

  -- Record VIP_ACTIVATED / VIP_DEACTIVATED ONLY on actual state transitions
  if (not coalesce(v_prev_active, false)) and coalesce(p_active, true) then
    perform public._enqueue_pravix_activity(
      'vip_act_' || p_target_user_id::text || '_' || extract(epoch from now())::bigint::text,
      'VIP_ACTIVATED',
      p_target_user_id,
      v_email,
      v_username,
      'System',
      null, null, null, null, null, null, null,
      jsonb_build_object(
        'plan', coalesce(p_plan, 'lifetime'),
        'source', coalesce(p_source, 'ADMIN'),
        'admin_email', v_admin_email
      ),
      '{}'::jsonb
    );
  elsif coalesce(v_prev_active, false) and (not coalesce(p_active, true)) then
    perform public._enqueue_pravix_activity(
      'vip_deact_' || p_target_user_id::text || '_' || extract(epoch from now())::bigint::text,
      'VIP_DEACTIVATED',
      p_target_user_id,
      v_email,
      v_username,
      'System',
      null, null, null, null, null, null, null,
      jsonb_build_object(
        'previous_plan', coalesce(v_prev_plan, 'lifetime'),
        'reason', coalesce(p_source, 'ADMIN'),
        'admin_email', v_admin_email
      ),
      '{}'::jsonb
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'plan', p_plan,
    'active', p_active
  );
end;
$$;

revoke all on function public.admin_set_user_entitlement(uuid, text, boolean, boolean, text) from public;
grant execute on function public.admin_set_user_entitlement(uuid, text, boolean, boolean, text) to authenticated;

-- 8. Integrate ACCOUNT_DELETED into admin_delete_user BEFORE deleting auth.users (history preserved!)
create or replace function public.admin_delete_user(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_username text;
  v_admin_email text := auth.jwt()->>'email';
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  if p_target_user_id is null then
    raise exception 'Target user_id is required';
  end if;

  if p_target_user_id = auth.uid() then
    raise exception 'Cannot delete your own currently signed-in admin account';
  end if;

  select
    u.email::text,
    coalesce(d.name, p.username, u.raw_user_meta_data->>'username', split_part(coalesce(u.email, ''), '@', 1))::text
  into v_email, v_username
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.display_names d on d.user_id = u.id
  where u.id = p_target_user_id;

  -- Record ACCOUNT_DELETED BEFORE deleting user records
  perform public._enqueue_pravix_activity(
    'acc_del_' || p_target_user_id::text || '_' || extract(epoch from now())::bigint::text,
    'ACCOUNT_DELETED',
    p_target_user_id,
    v_email,
    v_username,
    'Admin',
    null, null, null, null, null, null, null,
    null,
    jsonb_build_object('source', 'ADMIN_PANEL', 'admin_email', v_admin_email)
  );

  delete from public.listening_leaderboard where user_id = p_target_user_id;
  delete from public.user_entitlements where user_id = p_target_user_id;
  delete from public.pending_payments where user_id = p_target_user_id;
  delete from public.device_logs where user_id = p_target_user_id;
  delete from public.display_names where user_id = p_target_user_id;
  delete from public.profiles where id = p_target_user_id;
  delete from public.user_data where user_id = p_target_user_id;
  delete from auth.refresh_tokens where user_id = p_target_user_id::text;
  delete from auth.sessions where user_id = p_target_user_id;
  delete from auth.users where id = p_target_user_id;

  return jsonb_build_object('success', true, 'deleted_user_id', p_target_user_id);
end;
$$;

revoke all on function public.admin_delete_user(uuid) from public;
grant execute on function public.admin_delete_user(uuid) to authenticated;

-- 9. Safe stale-lock recovery helper for crashed workers (reclaims processing jobs > 2 mins old)
create or replace function public.reclaim_stale_notification_jobs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.pravix_notification_queue
     set status = 'pending',
         locked_at = null,
         last_error = coalesce(last_error, 'Worker lease expired; reclaimed')
   where status = 'processing'
     and locked_at is not null
     and locked_at < now() - interval '2 minutes';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.reclaim_stale_notification_jobs() from public;

-- 10. Automatic 1-minute Discord queue cron
-- Required extensions: pg_cron, pg_net, supabase_vault
-- Required Vault secret: DISCORD_CRON_SECRET (must match Edge Function secret DISCORD_CRON_SECRET)
-- Example Vault setup in SQL Editor: select vault.create_secret('<random-secret>', 'DISCORD_CRON_SECRET');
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
    raise warning 'Pravix Discord cron worker NOT scheduled: missing required extension(s) (pg_cron=%, pg_net=%, supabase_vault=%).',
      v_has_cron, v_has_net, v_has_vault;
    return;
  end if;

  select exists (
    select 1 from vault.decrypted_secrets where name = 'DISCORD_CRON_SECRET'
  ) into v_has_secret;

  if not v_has_secret then
    raise warning 'Pravix Vault secret DISCORD_CRON_SECRET is not configured; cron requests will fail closed (401) until created.';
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
exception when others then
  raise warning 'Pravix Discord cron scheduling failed (%): %', sqlstate, sqlerrm;
end $$;
