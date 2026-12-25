-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0014: FULL PRODUCTION SECURITY HARDENING
-- ==============================================================================
-- Closes all RLS and privilege escalation vectors:
--   1. Strict Admin check based ONLY on verified JWT email or admin_users table
--      (never trusts user-editable username or user_metadata).
--   2. Locks listening_leaderboard against direct client writes & caps XP per listen.
--   3. Locks pending_payments so users cannot view or approve others' payments.
--   4. Locks device_blacklist & device_logs so only Admin can manage bans or read logs.
-- Run once in Supabase SQL Editor -> + New query -> Run.

create or replace function public.is_pravix_admin_strict()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select (
    lower(coalesce(auth.jwt()->>'email', '')) in (
      'prince.kumar.dev.in@gmail.com',
      'prince12kumarixc@gmail.com'
    )
    or exists (
      select 1 from public.admin_users where user_id = auth.uid()
    )
  );
$$;

-- 1. Lock down listening_leaderboard (read-only for clients; writes ONLY via RPC)
drop policy if exists "Users can update own leaderboard stats" on public.listening_leaderboard;
drop policy if exists "Anyone can view leaderboard" on public.listening_leaderboard;
create policy "Anyone can view leaderboard"
  on public.listening_leaderboard for select
  using (true);

-- Harden record_listen_stats: cap p_seconds to 3600s (1 hr) per call & derive VIP status from DB
create or replace function public.record_listen_stats(
  p_seconds integer,
  p_is_premium boolean default false
)
returns json
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text;
  v_display_name text;
  v_actual_premium boolean := false;
  v_capped_seconds integer := least(3600, greatest(0, coalesce(p_seconds, 0)));
  v_earned_points bigint;
  v_stats public.listening_leaderboard%rowtype;
  v_rank integer;
begin
  perform public.reset_weekly_leaderboard_if_needed();

  if v_user_id is null then
    raise exception 'Authentication required to record leaderboard stats';
  end if;

  -- Never trust client p_is_premium; check authoritative user_entitlements
  select coalesce(e.active, false)
    into v_actual_premium
    from public.user_entitlements e
   where e.user_id = v_user_id;

  select p.username, coalesce(d.name, p.username)
    into v_username, v_display_name
    from public.profiles p
    left join public.display_names d on d.user_id = p.id
   where p.id = v_user_id;

  if v_username is null then
    v_username := 'user_' || substr(v_user_id::text, 1, 8);
    v_display_name := v_username;
  end if;

  v_earned_points := 10 + (v_capped_seconds / 60);
  if coalesce(v_actual_premium, false) then
    v_earned_points := round(v_earned_points * 1.5);
  end if;

  insert into public.listening_leaderboard (
    user_id, username, display_name, avatar_color, avatar_letter,
    tracks_played, seconds_listened, points, is_premium, last_listened_at, updated_at
  ) values (
    v_user_id, v_username, v_display_name, '#6366f1', upper(substr(v_display_name, 1, 1)),
    1, v_capped_seconds, v_earned_points, coalesce(v_actual_premium, false), now(), now()
  )
  on conflict (user_id) do update set
    username = excluded.username,
    display_name = excluded.display_name,
    tracks_played = public.listening_leaderboard.tracks_played + 1,
    seconds_listened = public.listening_leaderboard.seconds_listened + excluded.seconds_listened,
    points = public.listening_leaderboard.points + excluded.points,
    is_premium = excluded.is_premium,
    last_listened_at = now(),
    updated_at = now()
  returning * into v_stats;

  select count(*) + 1 into v_rank
    from public.listening_leaderboard
   where points > v_stats.points;

  return json_build_object(
    'success', true,
    'rank', v_rank,
    'points', v_stats.points,
    'tracksPlayed', v_stats.tracks_played,
    'secondsListened', v_stats.seconds_listened,
    'earnedPoints', v_earned_points
  );
end;
$$;

-- 2. Harden Admin RPCs to use is_pravix_admin_strict()
create or replace function public.admin_set_user_entitlement(
  p_target_user_id uuid,
  p_plan text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_is_vip boolean := (lower(trim(coalesce(p_plan, 'none'))) = 'lifetime');
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Strict Admin privileges required';
  end if;

  insert into public.user_entitlements (
    user_id, plan, is_lifetime, active, expires_at, granted_at, updated_at
  ) values (
    p_target_user_id,
    case when v_is_vip then 'lifetime' else 'none' end,
    v_is_vip,
    v_is_vip,
    null,
    now(),
    now()
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    is_lifetime = excluded.is_lifetime,
    active = excluded.active,
    expires_at = null,
    granted_at = case when v_is_vip then now() else public.user_entitlements.granted_at end,
    updated_at = now();

  update public.listening_leaderboard
     set is_premium = v_is_vip,
         updated_at = now()
   where user_id = p_target_user_id;

  return jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'plan', case when v_is_vip then 'lifetime' else 'none' end,
    'active', v_is_vip
  );
end;
$$;

create or replace function public.admin_set_user_xp(
  p_target_user_id uuid,
  p_points bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_clean_points bigint := greatest(0, coalesce(p_points, 0));
  v_username text;
  v_display_name text;
  v_is_premium boolean := false;
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Strict Admin privileges required';
  end if;

  select p.username, coalesce(d.name, p.username)
    into v_username, v_display_name
    from public.profiles p
    left join public.display_names d on d.user_id = p.id
   where p.id = p_target_user_id;

  if v_username is null then
    v_username := 'user_' || substr(p_target_user_id::text, 1, 8);
    v_display_name := v_username;
  end if;

  select coalesce(e.active, false)
    into v_is_premium
    from public.user_entitlements e
   where e.user_id = p_target_user_id;

  insert into public.listening_leaderboard (
    user_id, username, display_name, avatar_color, avatar_letter,
    tracks_played, seconds_listened, points, is_premium, last_listened_at, updated_at
  ) values (
    p_target_user_id, v_username, v_display_name, '#6366f1', upper(substr(v_display_name, 1, 1)),
    0, 0, v_clean_points, coalesce(v_is_premium, false), now(), now()
  )
  on conflict (user_id) do update set
    username = excluded.username,
    display_name = excluded.display_name,
    points = v_clean_points,
    updated_at = now();

  return jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'points', v_clean_points
  );
end;
$$;

-- 3. Lock pending_payments (user isolation + admin-only updates)
drop policy if exists "Anyone can submit payment" on public.pending_payments;
drop policy if exists "Anyone can view payments" on public.pending_payments;
drop policy if exists "Anyone can update payment status" on public.pending_payments;

drop policy if exists "Users insert own pending_payments" on public.pending_payments;
create policy "Users insert own pending_payments"
  on public.pending_payments for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and payment_status = 'pending_verification'
  );

drop policy if exists "Users view own pending_payments or admin views all" on public.pending_payments;
create policy "Users view own pending_payments or admin views all"
  on public.pending_payments for select
  using (auth.uid() = user_id or public.is_pravix_admin_strict());

drop policy if exists "Only admin updates pending_payments" on public.pending_payments;
create policy "Only admin updates pending_payments"
  on public.pending_payments for update
  using (public.is_pravix_admin_strict())
  with check (public.is_pravix_admin_strict());

-- 4. Lock device_blacklist (Admin-only write)
drop policy if exists "Admins can manage blacklist" on public.device_blacklist;
drop policy if exists "Only admin manages blacklist" on public.device_blacklist;
create policy "Only admin manages blacklist"
  on public.device_blacklist for all
  using (public.is_pravix_admin_strict())
  with check (public.is_pravix_admin_strict());

-- 5. Lock device_logs (Users can insert own logs; ONLY Admin can read logs)
drop policy if exists "Anyone can read device logs" on public.device_logs;
drop policy if exists "Only admin reads device logs" on public.device_logs;
create policy "Only admin reads device logs"
  on public.device_logs for select
  using (public.is_pravix_admin_strict());

-- 6. User entitlements: users read own, admin reads all
drop policy if exists "Users read own entitlements or admin reads all" on public.user_entitlements;
create policy "Users read own entitlements or admin reads all"
  on public.user_entitlements for select
  using (auth.uid() = user_id or public.is_pravix_admin_strict());

-- 7. Admin RPC: list all users with real email, username, display_name, VIP, and XP
create or replace function public.admin_list_users_full()
returns table (
  user_id uuid,
  email text,
  username text,
  display_name text,
  plan text,
  is_lifetime boolean,
  active boolean,
  points bigint
)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.is_pravix_admin_strict() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  return query
  select
    u.id as user_id,
    u.email::text as email,
    coalesce(p.username, u.raw_user_meta_data->>'username', split_part(coalesce(u.email, ''), '@', 1))::text as username,
    coalesce(d.name, u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', p.username, split_part(coalesce(u.email, ''), '@', 1))::text as display_name,
    coalesce(e.plan, 'none')::text as plan,
    coalesce(e.is_lifetime, false) as is_lifetime,
    coalesce(e.active, false) as active,
    coalesce(lb.points, 0)::bigint as points
  from auth.users u
  left join public.profiles p on p.id = u.id
  left join public.display_names d on d.user_id = u.id
  left join public.user_entitlements e on e.user_id = u.id
  left join public.listening_leaderboard lb on lb.user_id = u.id
  order by coalesce(lb.points, 0) desc, u.created_at desc
  limit 500;
end;
$$;

revoke all on function public.admin_list_users_full() from public;
grant execute on function public.admin_list_users_full() to authenticated;

-- 8. Admin RPC: delete a user completely by ID
create or replace function public.admin_delete_user(p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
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

-- 9. Clean up old demo/seed leaderboard entries
delete from public.listening_leaderboard
where lower(username) in (
  'aarav_beats', 'rohit_melody', 'ananya_vibes', 'kunal_sound',
  'sneha_tunes', 'dev_rhythm', 'priya_soundtrack', 'vikram_bass', 'prince_testing'
);
