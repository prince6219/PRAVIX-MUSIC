-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0012: WEEKLY LEADERBOARD RESET (MONDAY 12:00 AM IST)
-- ==============================================================================
-- Automatically resets everyone's XP (points = 0, tracks_played = 0,
-- seconds_listened = 0) every Monday at 12:00 AM IST (Asia/Kolkata).
-- Run once in Supabase SQL Editor -> + New query -> Run.

create table if not exists public.leaderboard_meta (
  id text primary key default 'weekly',
  week_start_ist timestamptz not null,
  reset_at timestamptz not null default now()
);

alter table public.leaderboard_meta enable row level security;

drop policy if exists "Anyone can read leaderboard_meta" on public.leaderboard_meta;
create policy "Anyone can read leaderboard_meta"
  on public.leaderboard_meta for select using (true);

-- Returns the timestamp of the current week's Monday 00:00:00 Asia/Kolkata
create or replace function public.current_ist_week_start()
returns timestamptz
language sql
stable
as $$
  select (date_trunc('week', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
$$;

-- Resets all leaderboard XP to 0 when a new Monday 12:00 AM IST week begins
create or replace function public.reset_weekly_leaderboard_if_needed()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week_start timestamptz := public.current_ist_week_start();
  v_recorded_week timestamptz;
begin
  select week_start_ist into v_recorded_week
  from public.leaderboard_meta
  where id = 'weekly';

  if v_recorded_week is null then
    insert into public.leaderboard_meta (id, week_start_ist, reset_at)
    values ('weekly', v_week_start, now())
    on conflict (id) do nothing;
    return;
  end if;

  if v_recorded_week < v_week_start then
    update public.listening_leaderboard
       set points = 0,
           tracks_played = 0,
           seconds_listened = 0,
           updated_at = now()
     where points <> 0
        or tracks_played <> 0
        or seconds_listened <> 0;

    update public.leaderboard_meta
       set week_start_ist = v_week_start,
           reset_at = now()
     where id = 'weekly';
  end if;
end;
$$;

-- Update record_listen_stats to enforce Monday 12:00 AM IST reset before awarding XP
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
  perform public.reset_weekly_leaderboard_if_needed();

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

-- Update get_leaderboard to trigger Monday 12:00 AM IST reset when week rolls over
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
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.reset_weekly_leaderboard_if_needed();

  return query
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
end;
$$;

grant execute on function public.reset_weekly_leaderboard_if_needed() to anon, authenticated;
grant execute on function public.record_listen_stats(integer, boolean) to authenticated;
grant execute on function public.get_leaderboard(integer) to anon, authenticated;
