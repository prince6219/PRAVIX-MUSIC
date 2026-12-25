-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0013: ADMIN-ONLY MANUAL XP CONTROL
-- ==============================================================================
-- Allows ONLY the Admin to manually set any user's leaderboard XP.
-- Regular users cannot call this RPC (enforced by server-side auth check).
-- Run once in Supabase SQL Editor -> + New query -> Run.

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
  v_caller_id uuid := auth.uid();
  v_caller_email text := lower(coalesce(auth.jwt()->>'email', ''));
  v_is_admin boolean := false;
  v_clean_points bigint := greatest(0, coalesce(p_points, 0));
  v_username text;
  v_display_name text;
  v_is_premium boolean := false;
begin
  -- Strict Admin check (never available to regular users)
  if v_caller_email in ('prince.kumar.dev.in@gmail.com', 'prince12kumarixc@gmail.com') then
    v_is_admin := true;
  elsif exists (select 1 from public.admin_users where user_id = v_caller_id) then
    v_is_admin := true;
  elsif exists (select 1 from public.profiles where id = v_caller_id and lower(username) in ('prince', 'admin')) then
    v_is_admin := true;
  end if;

  if not v_is_admin then
    raise exception 'Unauthorized: Only Admin can modify user XP';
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

grant execute on function public.admin_set_user_xp(uuid, bigint) to authenticated;
