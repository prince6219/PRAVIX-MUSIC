-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0010: REAL USERS ONLY LEADERBOARD & CLEANUP
-- ==============================================================================
-- 1. Removes any bot, test, dummy, or seeded entries from listening_leaderboard.
-- 2. Ensures get_leaderboard only returns real registered users from profiles.
-- 3. Ensures record_listen_stats always saves real username and updates points.

-- Remove bot / test / dummy / orphan entries from listening_leaderboard
delete from public.listening_leaderboard
where lower(trim(username)) like 'qaphase%'
   or lower(trim(username)) like 'seed%'
   or lower(trim(username)) like 'test%'
   or lower(trim(username)) like 'dummy%'
   or lower(trim(username)) like 'bot%'
   or user_id not in (select id from public.profiles);

-- Update get_leaderboard RPC to strictly join profiles and exclude any bot/test accounts
create or replace function public.get_leaderboard(p_limit integer default 50)
returns table (
  rank bigint,
  user_id uuid,
  username text,
  display_name text,
  avatar_color text,
  avatar_letter text,
  tracks_played integer,
  seconds_listened bigint,
  points bigint,
  is_premium boolean,
  last_listened_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    row_number() over (order by l.points desc, l.tracks_played desc, l.seconds_listened desc) as rank,
    l.user_id,
    p.username,
    coalesce(l.display_name, p.username) as display_name,
    l.avatar_color,
    upper(substr(coalesce(l.display_name, p.username), 1, 1)) as avatar_letter,
    l.tracks_played,
    l.seconds_listened,
    l.points,
    l.is_premium,
    l.last_listened_at
  from public.listening_leaderboard l
  inner join public.profiles p on p.id = l.user_id
  where p.username is not null
    and length(trim(p.username)) > 0
    and lower(trim(p.username)) not like 'qaphase%'
    and lower(trim(p.username)) not like 'seed%'
    and lower(trim(p.username)) not like 'test%'
    and lower(trim(p.username)) not like 'dummy%'
    and lower(trim(p.username)) not like 'bot%'
  order by l.points desc, l.tracks_played desc
  limit coalesce(p_limit, 50);
$$;

-- Fix record_listen_stats to use display_names.name (actual column name)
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
  v_user_id uuid;
  v_username text;
  v_display_name text;
  v_earned_points bigint;
  v_stats public.listening_leaderboard%rowtype;
  v_rank integer;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required to record leaderboard stats';
  end if;

  select p.username, coalesce(d.name, p.username)
    into v_username, v_display_name
    from public.profiles p
    left join public.display_names d on d.user_id = p.id
   where p.id = v_user_id;

  if v_username is null then
    v_username := 'user_' || substr(v_user_id::text, 1, 8);
    v_display_name := v_username;
  end if;

  v_earned_points := 10 + (greatest(0, p_seconds) / 60);
  if p_is_premium then
    v_earned_points := round(v_earned_points * 1.5);
  end if;

  insert into public.listening_leaderboard (
    user_id, username, display_name, avatar_color, avatar_letter,
    tracks_played, seconds_listened, points, is_premium, last_listened_at, updated_at
  ) values (
    v_user_id, v_username, v_display_name, '#6366f1', upper(substr(v_display_name, 1, 1)),
    1, greatest(0, p_seconds), v_earned_points, p_is_premium, now(), now()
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

grant execute on function public.record_listen_stats(integer, boolean) to authenticated;
grant execute on function public.get_leaderboard(integer) to anon, authenticated;
