-- ==============================================================================
-- PRAVIX MUSIC - LISTENING LEADERBOARD & COMPETITION SCHEMA (Migration 0007)
-- ==============================================================================

create table if not exists public.listening_leaderboard (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  display_name text,
  avatar_color text not null default '#6366f1',
  avatar_letter text not null default 'P',
  tracks_played integer not null default 0,
  seconds_listened bigint not null default 0,
  points bigint not null default 0,
  is_premium boolean not null default false,
  streak_days integer not null default 1,
  last_listened_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leaderboard_points on public.listening_leaderboard(points desc);
create index if not exists idx_leaderboard_tracks on public.listening_leaderboard(tracks_played desc);

-- Enable RLS
alter table public.listening_leaderboard enable row level security;

-- Everyone can read the leaderboard
create policy "Anyone can view leaderboard"
  on public.listening_leaderboard
  for select
  using (true);

-- Authenticated users can insert/update their own row
create policy "Users can update own leaderboard stats"
  on public.listening_leaderboard
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- RPC: Record a track listen and update competition points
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

  -- Look up profile username / display name
  select p.username, coalesce(d.display_name, p.username)
    into v_username, v_display_name
    from public.profiles p
    left join public.display_names d on d.user_id = p.id
   where p.id = v_user_id;

  if v_username is null then
    v_username := 'user_' || substr(v_user_id::text, 1, 8);
    v_display_name := v_username;
  end if;

  -- Points system: 10 points per song + 1 point per 60 seconds listened.
  -- Premium members earn 1.5x bonus XP!
  v_earned_points := 10 + (greatest(0, p_seconds) / 60);
  if p_is_premium then
    v_earned_points := round(v_earned_points * 1.5);
  end if;

  insert into public.listening_leaderboard (
    user_id,
    username,
    display_name,
    avatar_color,
    avatar_letter,
    tracks_played,
    seconds_listened,
    points,
    is_premium,
    last_listened_at,
    updated_at
  ) values (
    v_user_id,
    v_username,
    v_display_name,
    '#6366f1',
    upper(substr(v_display_name, 1, 1)),
    1,
    greatest(0, p_seconds),
    v_earned_points,
    p_is_premium,
    now(),
    now()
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

  -- Calculate rank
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

-- RPC: Get Top Leaderboard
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
    row_number() over (order by points desc, tracks_played desc, seconds_listened desc) as rank,
    user_id,
    username,
    coalesce(display_name, username) as display_name,
    avatar_color,
    avatar_letter,
    tracks_played,
    seconds_listened,
    points,
    is_premium,
    last_listened_at
  from public.listening_leaderboard
  order by points desc, tracks_played desc
  limit coalesce(p_limit, 50);
$$;

grant execute on function public.record_listen_stats(integer, boolean) to authenticated;
grant execute on function public.get_leaderboard(integer) to anon, authenticated;
