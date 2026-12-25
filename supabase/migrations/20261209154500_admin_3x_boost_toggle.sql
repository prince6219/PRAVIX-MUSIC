-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION: TOGGLABLE ADMIN 3X LEADERBOARD MULTIPLIER
-- ==============================================================================
-- Allows an authorized Admin (is_pravix_admin_strict()) to toggle the 3x
-- leaderboard boost ON/OFF from the Admin Panel via p_admin_boost.
-- Non-admin callers always stay at 1x regardless of p_admin_boost.

drop function if exists public.record_listen_stats(integer, boolean);

create or replace function public.record_listen_stats(
  p_seconds integer,
  p_is_premium boolean default false,
  p_admin_boost boolean default false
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
  v_multiplier integer := case when coalesce(p_admin_boost, false) and public.is_pravix_admin_strict() then 3 else 1 end;
  v_effective_tracks integer := 1 * v_multiplier;
  v_effective_seconds integer := v_capped_seconds * v_multiplier;
  v_earned_points bigint;
  v_stats public.listening_leaderboard%rowtype;
  v_rank integer;
begin
  perform public.reset_weekly_leaderboard_if_needed();

  if v_user_id is null then
    raise exception 'Authentication required to record leaderboard stats';
  end if;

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
  v_earned_points := v_earned_points * v_multiplier;

  insert into public.listening_leaderboard (
    user_id, username, display_name, avatar_color, avatar_letter,
    tracks_played, seconds_listened, points, is_premium, last_listened_at, updated_at
  ) values (
    v_user_id, v_username, v_display_name, '#6366f1', upper(substr(v_display_name, 1, 1)),
    v_effective_tracks, v_effective_seconds, v_earned_points, coalesce(v_actual_premium, false), now(), now()
  )
  on conflict (user_id) do update set
    username = excluded.username,
    display_name = excluded.display_name,
    tracks_played = public.listening_leaderboard.tracks_played + v_effective_tracks,
    seconds_listened = public.listening_leaderboard.seconds_listened + v_effective_seconds,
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

grant execute on function public.record_listen_stats(integer, boolean, boolean) to authenticated;
