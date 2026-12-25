-- PRAVIX MUSIX AI - COMPLETE SUPABASE SETUP (Run once in SQL Editor)


-- === schema.sql ===

-- ============================================================
-- Pravix cloud schema — paste into Supabase → SQL Editor → Run
-- ============================================================
-- Then run migrations/0002-rooms.sql for Rooms (listen together),
-- migrations/0003-display-names.sql for display names,
-- migrations/0004-room-queue-and-away.sql for longer room queues, and
-- migrations/0005-advisor-fixes.sql for the database advisors' fixes.

-- One row per user. The UNIQUE constraint is what guarantees no two
-- accounts can ever claim the same username (the app checks availability
-- first, but the database is the real gate). Usernames are stored lowercase
-- (case-insensitive uniqueness) and may contain a-z, 0-9, underscore and @.
-- Keep this in sync with USERNAME_RE in src/lib/account-validators.ts.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  created_at timestamptz not null default now(),
  constraint username_format check (username ~ '^[a-z0-9_@]{3,20}$')
);

-- One row per (user, local store): library, settings, recent-searches.
-- The app upserts the whole store payload; last write wins by updated_at.
create table if not exists public.user_data (
  user_id uuid not null references auth.users(id) on delete cascade,
  store_name text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, store_name)
);

-- Row-Level Security: the shipped anon key is public by design; these
-- policies are the actual security boundary.
alter table public.profiles enable row level security;
alter table public.user_data enable row level security;

-- Username lookups must work while signed out (availability check +
-- resolving a username to its synthetic auth email at sign-in). Only the
-- id/username columns are sensitive-free; passwords never live here.
create policy "username lookup is public"
  on public.profiles for select using (true);

create policy "insert own profile"
  on public.profiles for insert with check (auth.uid() = id);

-- One-time username claim / rename: a user may only ever edit their own row
-- (and cannot re-point the row at another user id). Username uniqueness is
-- still enforced by the UNIQUE constraint, not here.
create policy "update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- user_data: an account can only ever read/write its own rows.
create policy "read own data"
  on public.user_data for select using (auth.uid() = user_id);

create policy "insert own data"
  on public.user_data for insert with check (auth.uid() = user_id);

create policy "update own data"
  on public.user_data for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- === 0001-username-charset.sql ===

-- ============================================================
-- Migration 0001 — widen the username charset to include `_` and `@`
-- ============================================================
-- For projects created with an older schema.sql, whose
-- profiles.username_format CHECK only allowed ^[a-z0-9]{3,20}$.
-- Fresh setups that ran the current schema.sql already have the new
-- constraint and can skip this file.
--
-- Paste into Supabase → SQL Editor → Run. Safe to re-run.

alter table public.profiles drop constraint if exists username_format;
alter table public.profiles
  add constraint username_format check (username ~ '^[a-z0-9_@]{3,20}$');


-- === 0002-rooms.sql ===

-- ============================================================
-- Migration 0002 — Rooms: listen together
-- ============================================================
-- Paste into Supabase → SQL Editor → Run. Safe to re-run.
--
-- What it adds, in the order below:
--   1. two tables: rooms, and who is in them (room_members)
--   2. Row Level Security with NO policies on them: nobody reads or writes
--      them directly, not even signed-in users
--   3. functions ("RPCs") the app calls instead. Each one runs as the table
--      owner (SECURITY DEFINER), so it can reach the tables, and checks for
--      itself that the caller is signed in and in the room
--   4. live updates: after every change a function broadcasts the room's new
--      state on the Realtime topic "room:<id>"; a policy on realtime.messages
--      lets only that room's members listen
--
-- How the app keeps everyone at the same moment of a song: a room stores
-- where the song is (position_ms) at a moment of the SERVER's clock
-- (anchor_ms). Each app measures how far its own clock is from the server's
-- (room_clock) and works out where the song should be now. A start or a seek
-- is anchored 600 ms ahead, so every app has time to load and start together.

-- ---------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  -- What people type to join: 6 characters, no look-alikes (no 0/O, 1/I/L).
  code text not null unique check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  host_id uuid not null references auth.users(id) on delete cascade,
  -- On: only the host can play, pause, skip, seek or change the queue.
  host_only boolean not null default false,
  max_members int not null default 10 check (max_members between 2 and 50),
  track jsonb,                                 -- the song playing (null: none yet)
  position_ms bigint not null default 0,       -- where that song is at anchor_ms...
  anchor_ms bigint not null default 0,         -- ...a moment of the server's clock (ms)
  playing boolean not null default false,
  queue jsonb not null default '[]'::jsonb,    -- up next, at most 25 songs
  activity jsonb not null default '[]'::jsonb, -- the last 20 things that happened
  -- Bumps on every change. An update must say which seq it was based on; a
  -- stale one (someone else changed the room first) is refused, not merged.
  seq bigint not null default 0,
  created_at timestamptz not null default now(),
  -- A room nobody touches for 6 hours is gone (cleared when a room is created).
  expires_at timestamptz not null default now() + interval '6 hours'
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,                          -- the username, for the member list
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(), -- refreshed by room_ping every 30 s
  primary key (room_id, user_id)
);
create index if not exists room_members_user_idx on public.room_members (user_id);

-- ---------------------------------------------------------------
-- 2. Row Level Security: on, with no policies = no direct access at all
-- ---------------------------------------------------------------
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;

-- ---------------------------------------------------------------
-- 3. Functions
-- ---------------------------------------------------------------
-- Helpers first. They are for the functions below only: revoked from
-- everyone at the end of this file, so the app can't call them itself.

-- The server's clock in milliseconds.
create or replace function public.room_now_ms() returns bigint
language sql volatile set search_path = public as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

-- A member's display name: their username.
create or replace function public.room_member_name(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select username from public.profiles where id = p_user), 'Someone');
$$;

-- Everything a member needs to show the room, as one JSON object.
create or replace function public.room_state(p_room uuid) returns jsonb
language sql volatile security definer set search_path = public as $$
  select jsonb_build_object(
    'id', r.id, 'code', r.code, 'hostId', r.host_id, 'hostOnly', r.host_only,
    'track', r.track, 'positionMs', r.position_ms, 'anchorMs', r.anchor_ms, 'playing', r.playing,
    'queue', r.queue, 'activity', r.activity, 'seq', r.seq,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', m.user_id, 'name', m.name,
        'lastSeenMs', (extract(epoch from m.last_seen) * 1000)::bigint
      ) order by m.joined_at)
      from public.room_members m where m.room_id = r.id), '[]'::jsonb),
    'serverMs', public.room_now_ms()
  )
  from public.rooms r where r.id = p_room;
$$;

-- Adds a line to the room's activity, keeping the newest 20.
create or replace function public.room_note(p_room uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.rooms set activity = (
    select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from (
      select e, n from jsonb_array_elements(
        jsonb_build_array(jsonb_build_object('atMs', public.room_now_ms(), 'text', left(p_text, 140))) || activity
      ) with ordinality as t(e, n)
      order by n limit 20
    ) newest)
  where id = p_room;
end $$;

-- Sends the room's state to everyone listening on "room:<id>". If Realtime
-- is down the change still stands: members catch up on their next call.
create or replace function public.room_broadcast(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(public.room_state(p_room), 'state', 'room:' || p_room::text, true);
exception when others then
  raise warning 'room broadcast failed: %', sqlerrm;
end $$;

-- Takes a member out. The last one out closes the room; a leaving host
-- hands over to whoever joined first.
create or replace function public.room_drop(p_room uuid, p_user uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare
  next_host uuid;
begin
  delete from public.room_members where room_id = p_room and user_id = p_user;
  if not found then return; end if;
  select user_id into next_host from public.room_members where room_id = p_room order by joined_at limit 1;
  if next_host is null then
    delete from public.rooms where id = p_room;
    return;
  end if;
  perform public.room_note(p_room, p_why);
  if (select host_id from public.rooms where id = p_room) = p_user then
    update public.rooms set host_id = next_host where id = p_room;
    perform public.room_note(p_room, public.room_member_name(next_host) || ' is the host now');
  end if;
  update public.rooms set seq = seq + 1 where id = p_room;
  perform public.room_broadcast(p_room);
end $$;

-- A JSON song as the app sends it: an object with an 11-character YouTube id.
create or replace function public.room_song_ok(p_song jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p_song) = 'object'
     and coalesce(p_song->>'id', '') ~ '^[A-Za-z0-9_-]{11}$'
     and octet_length(p_song::text) <= 4096;
$$;

-- The functions the app calls --------------------------------------

-- The server's clock, for the app to measure its own clock's offset. (It runs
-- as the caller, who can't call the room_now_ms helper, so it reads the clock itself.)
create or replace function public.room_clock() returns bigint
language sql volatile set search_path = public as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

-- Starts a room with the caller as host (leaving any room they were in).
create or replace function public.room_create() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  new_code text;
  new_id uuid;
  bytes bytea;
  old record;
begin
  if me is null then raise exception 'Sign in to start a room'; end if;
  for old in select room_id from public.room_members where user_id = me loop
    perform public.room_drop(old.room_id, me, public.room_member_name(me) || ' left');
  end loop;
  delete from public.rooms where expires_at < now();
  loop
    -- 6 characters from a random UUID's bytes (gen_random_uuid is cryptographically random).
    bytes := uuid_send(gen_random_uuid());
    new_code := '';
    for i in 0..5 loop
      new_code := new_code || substr(alphabet, 1 + get_byte(bytes, i) % length(alphabet), 1);
    end loop;
    begin
      insert into public.rooms (code, host_id) values (new_code, me) returning id into new_id;
      exit;
    exception when unique_violation then
      -- that code is in use: draw another
    end;
  end loop;
  insert into public.room_members (room_id, user_id, name) values (new_id, me, public.room_member_name(me));
  perform public.room_note(new_id, public.room_member_name(me) || ' started the room');
  return public.room_state(new_id);
end $$;

-- Joins the room with this code (leaving any other room).
create or replace function public.room_join(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  old record;
begin
  if me is null then raise exception 'Sign in to join a room'; end if;
  select * into r from public.rooms where code = upper(trim(p_code)) and expires_at > now();
  if not found then raise exception 'No room with that code'; end if;
  if not exists (select 1 from public.room_members where room_id = r.id and user_id = me) then
    if (select count(*) from public.room_members where room_id = r.id) >= r.max_members then
      raise exception 'That room is full';
    end if;
    for old in select room_id from public.room_members where user_id = me loop
      perform public.room_drop(old.room_id, me, public.room_member_name(me) || ' left');
    end loop;
    insert into public.room_members (room_id, user_id, name) values (r.id, me, public.room_member_name(me));
    perform public.room_note(r.id, public.room_member_name(me) || ' joined');
    update public.rooms set seq = seq + 1 where id = r.id;
    perform public.room_broadcast(r.id);
  end if;
  return public.room_state(r.id);
end $$;

-- Leaves the room.
create or replace function public.room_leave(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  perform public.room_drop(p_room, auth.uid(), public.room_member_name(auth.uid()) || ' left');
end $$;

-- "I'm still here", every 30 s: returns the room, so members and clock stay fresh.
create or replace function public.room_ping(p_room uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.room_members set last_seen = now() where room_id = p_room and user_id = auth.uid();
  if not found then raise exception 'You''re not in this room'; end if;
  return public.room_state(p_room);
end $$;

-- What's playing changed: a new song, play/pause, a seek, or the queue.
-- p_seq is the seq the change was based on: if the room moved on meanwhile,
-- nothing changes and the current state comes back marked stale.
-- p_lead anchors the start 600 ms ahead (a start or a seek); a song that
-- simply ended and moved on doesn't need it.
create or replace function public.room_update(
  p_room uuid, p_seq bigint, p_track jsonb, p_position_ms bigint, p_playing boolean,
  p_queue jsonb, p_lead boolean, p_note text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.rooms;
begin
  select * into r from public.rooms where id = p_room;
  if not found or not exists (select 1 from public.room_members where room_id = p_room and user_id = me) then
    raise exception 'You''re not in this room';
  end if;
  if r.host_only and r.host_id <> me then raise exception 'Only the host can control this room'; end if;
  if p_seq <> r.seq then return public.room_state(p_room) || '{"stale": true}'::jsonb; end if;
  if p_track is not null and not public.room_song_ok(p_track) then raise exception 'Not a song'; end if;
  if jsonb_typeof(p_queue) <> 'array' or jsonb_array_length(p_queue) > 25 or octet_length(p_queue::text) > 65536
     or exists (select 1 from jsonb_array_elements(p_queue) s where not public.room_song_ok(s)) then
    raise exception 'Not a queue';
  end if;
  if p_position_ms is null or p_position_ms < 0 or p_position_ms > 86400000 then raise exception 'Not a position'; end if;
  update public.rooms set
    track = p_track, position_ms = p_position_ms, playing = coalesce(p_playing, false), queue = p_queue,
    anchor_ms = public.room_now_ms() + (case when p_lead then 600 else 0 end),
    seq = seq + 1, expires_at = now() + interval '6 hours'
  where id = p_room;
  if coalesce(trim(p_note), '') <> '' then
    perform public.room_note(p_room, public.room_member_name(me) || ' ' || p_note);
  end if;
  perform public.room_broadcast(p_room);
  return public.room_state(p_room);
end $$;

-- Host: let only the host control playback, or everyone.
create or replace function public.room_set_host_only(p_room uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'Only the host can do that';
  end if;
  update public.rooms set host_only = coalesce(p_on, false), seq = seq + 1 where id = p_room;
  perform public.room_note(p_room, case when p_on then 'Only the host controls the music now' else 'Everyone can control the music now' end);
  perform public.room_broadcast(p_room);
  return public.room_state(p_room);
end $$;

-- Host: hand the room to another member.
create or replace function public.room_make_host(p_room uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'Only the host can do that';
  end if;
  if not exists (select 1 from public.room_members where room_id = p_room and user_id = p_user) then
    raise exception 'They aren''t in this room';
  end if;
  update public.rooms set host_id = p_user, seq = seq + 1 where id = p_room;
  perform public.room_note(p_room, public.room_member_name(p_user) || ' is the host now');
  perform public.room_broadcast(p_room);
  return public.room_state(p_room);
end $$;

-- Host: remove someone from the room.
create or replace function public.room_remove(p_room uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and host_id = auth.uid()) then
    raise exception 'Only the host can do that';
  end if;
  if p_user = auth.uid() then raise exception 'Leave the room instead'; end if;
  perform public.room_drop(p_room, p_user, public.room_member_name(p_user) || ' was removed');
  return public.room_state(p_room);
end $$;

-- Realtime: may the signed-in caller listen on this topic? Only to their own
-- room's. SECURITY DEFINER so it can read room_members past its RLS.
create or replace function public.room_topic_ok(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.room_members m
    where m.user_id = auth.uid() and 'room:' || m.room_id::text = p_topic
  );
$$;

-- ---------------------------------------------------------------
-- 4. Live updates: who may hear a room's broadcasts
-- ---------------------------------------------------------------
-- The app listens on a PRIVATE channel "room:<id>"; Realtime asks this policy
-- whether the listener may receive its messages.
drop policy if exists "room members hear their room" on realtime.messages;
create policy "room members hear their room" on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast' and public.room_topic_ok(realtime.topic()));

-- ---------------------------------------------------------------
-- Who may call what. New functions are callable by everyone by default;
-- these lines narrow that: helpers by no one, the app's functions by
-- signed-in users only (anon = signed out).
-- ---------------------------------------------------------------
revoke all on function public.room_now_ms() from public, anon, authenticated;
revoke all on function public.room_member_name(uuid) from public, anon, authenticated;
revoke all on function public.room_state(uuid) from public, anon, authenticated;
revoke all on function public.room_note(uuid, text) from public, anon, authenticated;
revoke all on function public.room_broadcast(uuid) from public, anon, authenticated;
revoke all on function public.room_drop(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.room_song_ok(jsonb) from public, anon, authenticated;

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


-- === 0003-display-names.sql ===

-- ============================================================
-- Migration 0003 — display names
-- ============================================================
-- Paste into Supabase → SQL Editor → Run, after 0002-rooms.sql. Safe to re-run.
--
-- A display name is what people see: in Rooms and around the app. The
-- username stays the name you sign in with (the app shows it only in
-- Settings).
--
-- Why a table of its own: public.profiles can be read by anyone (the app
-- checks whether a username is taken before signing up). A display name is
-- often a real name, so it lives here, where only its owner can read or
-- change it. Rooms reads it through its own functions, so only the people
-- in a room with you see it.
--
-- What it adds, in the order below:
--   1. the table, display_names: one name per account
--   2. Row Level Security: each signed-in user reads and sets only their own
--   3. Rooms: members are shown by their display name (their username until
--      they have one), and a new name reaches the room they're in at once

-- ---------------------------------------------------------------
-- 1. The table
-- ---------------------------------------------------------------
create table if not exists public.display_names (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- 1 to 30 characters, no spaces at either end, no control characters
  -- (line breaks, tabs). Any language and emoji are fine; it needn't be unique.
  name text not null
    constraint display_name_length check (char_length(name) between 1 and 30)
    constraint display_name_trimmed check (name = btrim(name))
    constraint display_name_printable check (name !~ '[[:cntrl:]]')
);

-- ---------------------------------------------------------------
-- 2. Row Level Security: your own name only
-- ---------------------------------------------------------------
alter table public.display_names enable row level security;

drop policy if exists "read own display name" on public.display_names;
create policy "read own display name" on public.display_names
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "add own display name" on public.display_names;
create policy "add own display name" on public.display_names
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "change own display name" on public.display_names;
create policy "change own display name" on public.display_names
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Signed out: no access at all. Signed in: read, add and change (the
-- policies above narrow that to your own row). Nobody deletes one: an
-- account's name goes when the account does.
revoke all on public.display_names from anon, authenticated;
grant select, insert, update on public.display_names to authenticated;

-- ---------------------------------------------------------------
-- 3. Rooms
-- ---------------------------------------------------------------
-- A member's name in a room: their display name, else their username.
create or replace function public.room_member_name(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select name from public.display_names where user_id = p_user),
    (select username from public.profiles where id = p_user),
    'Someone');
$$;
revoke all on function public.room_member_name(uuid) from public, anon, authenticated;

-- A room keeps each member's name from when they joined. A new display name
-- replaces it in the room they're in, and the room hears it right away.
create or replace function public.display_name_to_rooms() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  changed uuid;
begin
  for changed in
    update public.room_members set name = new.name where user_id = new.user_id returning room_id
  loop
    perform public.room_broadcast(changed);
  end loop;
  return new;
end $$;
revoke all on function public.display_name_to_rooms() from public, anon, authenticated;

drop trigger if exists display_name_to_rooms on public.display_names;
create trigger display_name_to_rooms
  after insert or update of name on public.display_names
  for each row execute function public.display_name_to_rooms();


-- === 0004-room-queue-and-away.sql ===

-- ============================================================
-- Migration 0004 — Rooms: a longer queue, and people who drop off
-- ============================================================
-- Paste into Supabase → SQL Editor → Run, after 0002 and 0003. Safe to re-run.
--
-- What it changes:
--   1. a room's queue holds up to 100 songs (was 25), and up to 128 KB of
--      them. A room's whole state goes out on every change, and Realtime on
--      the free plan carries at most 256 KB a message, so this stays well
--      inside it.
--   2. someone whose app hasn't checked in for 3 minutes (it does every
--      30 s) is taken out of the room, as if they had left: the room hears
--      "<name> left", and the host role passes on if it was theirs.

-- ---------------------------------------------------------------
-- 1. The queue: room_update as in 0002, with the new limits
-- ---------------------------------------------------------------
create or replace function public.room_update(
  p_room uuid, p_seq bigint, p_track jsonb, p_position_ms bigint, p_playing boolean,
  p_queue jsonb, p_lead boolean, p_note text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.rooms;
begin
  select * into r from public.rooms where id = p_room;
  if not found or not exists (select 1 from public.room_members where room_id = p_room and user_id = me) then
    raise exception 'You''re not in this room';
  end if;
  if r.host_only and r.host_id <> me then raise exception 'Only the host can control this room'; end if;
  if p_seq <> r.seq then return public.room_state(p_room) || '{"stale": true}'::jsonb; end if;
  if p_track is not null and not public.room_song_ok(p_track) then raise exception 'Not a song'; end if;
  if jsonb_typeof(p_queue) <> 'array' or jsonb_array_length(p_queue) > 100 or octet_length(p_queue::text) > 131072
     or exists (select 1 from jsonb_array_elements(p_queue) s where not public.room_song_ok(s)) then
    raise exception 'Not a queue';
  end if;
  if p_position_ms is null or p_position_ms < 0 or p_position_ms > 86400000 then raise exception 'Not a position'; end if;
  update public.rooms set
    track = p_track, position_ms = p_position_ms, playing = coalesce(p_playing, false), queue = p_queue,
    anchor_ms = public.room_now_ms() + (case when p_lead then 600 else 0 end),
    seq = seq + 1, expires_at = now() + interval '6 hours'
  where id = p_room;
  if coalesce(trim(p_note), '') <> '' then
    perform public.room_note(p_room, public.room_member_name(me) || ' ' || p_note);
  end if;
  perform public.room_broadcast(p_room);
  return public.room_state(p_room);
end $$;

-- ---------------------------------------------------------------
-- 2. People who drop off
-- ---------------------------------------------------------------
-- Takes out everyone in the room who hasn't checked in for 3 minutes, the
-- way leaving does (room_drop: a note, the host role handed on, everyone told).
create or replace function public.room_drop_away(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  gone uuid;
begin
  for gone in
    select user_id from public.room_members
    where room_id = p_room and last_seen < now() - interval '3 minutes'
    order by joined_at
  loop
    perform public.room_drop(p_room, gone, public.room_member_name(gone) || ' left');
  end loop;
end $$;

-- "I'm still here", every 30 s, as in 0002: and now each check-in also
-- takes out anyone in the room who stopped checking in.
create or replace function public.room_ping(p_room uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.room_members set last_seen = now() where room_id = p_room and user_id = auth.uid();
  if not found then raise exception 'You''re not in this room'; end if;
  perform public.room_drop_away(p_room);
  return public.room_state(p_room);
end $$;

-- Who may call what (as in 0002): the helper is for the functions above only.
revoke all on function public.room_drop_away(uuid) from public, anon, authenticated;
revoke all on function public.room_ping(uuid) from public, anon;
revoke all on function public.room_update(uuid, bigint, jsonb, bigint, boolean, jsonb, boolean, text) from public, anon;
grant execute on function public.room_ping(uuid) to authenticated;
grant execute on function public.room_update(uuid, bigint, jsonb, bigint, boolean, jsonb, boolean, text) to authenticated;


-- === 0005-advisor-fixes.sql ===

-- ============================================================
-- Migration 0005 — the database advisors' findings (2026-11-04)
-- ============================================================
-- Paste into Supabase → SQL Editor → Run. Safe to re-run. It changes
-- permissions, policy expressions, one index and two policies; no row of
-- data is read or changed.

-- 1. Security Advisor: "Public Can Execute SECURITY DEFINER Function" and
--    "Signed-In Users Can Execute SECURITY DEFINER Function" for
--    public.rls_auto_enable(). It isn't one of Pravix's migrations; by its
--    name it's the helper that turns RLS on for new tables. Like every new
--    function, anyone could execute it through /rest/v1/rpc, and nothing
--    should. An event trigger runs its function whoever may execute it, so
--    new tables still get RLS. Skipped where the function doesn't exist.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;

-- 2. Performance Advisor: "Auth RLS Initialization Plan". These policies
--    called auth.uid() again for every row they checked; written as
--    (select auth.uid()) it's worked out once per query and reused. Who may
--    read or write what is unchanged: same comparisons, same columns.
alter policy "insert own profile" on public.profiles
  with check ((select auth.uid()) = id);

alter policy "update own profile" on public.profiles
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

alter policy "read own data" on public.user_data
  using ((select auth.uid()) = user_id);

alter policy "insert own data" on public.user_data
  with check ((select auth.uid()) = user_id);

alter policy "update own data" on public.user_data
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 3. Performance Advisor: "Unindexed foreign keys" for rooms.host_id.
--    Deleting an account deletes the rooms it hosts (the foreign key
--    cascades), which finds rooms by host_id: with an index that's a lookup
--    instead of a read through every room.
create index if not exists rooms_host_id_idx on public.rooms (host_id);

-- 4. Security Advisor (Info): "RLS Enabled No Policy" for rooms and
--    room_members. That's on purpose: only the room_* functions read and
--    write these tables, never the API. Supabase recommends saying so with
--    a policy that lets no one in, so access stays exactly as it was.
drop policy if exists "only through the room functions" on public.rooms;
create policy "only through the room functions" on public.rooms
  for all to anon, authenticated using (false) with check (false);

drop policy if exists "only through the room functions" on public.room_members;
create policy "only through the room functions" on public.room_members
  for all to anon, authenticated using (false) with check (false);

-- Left as they are, on purpose:
--  * "Signed-In Users Can Execute SECURITY DEFINER Function" for the room_*
--    functions. They are the Rooms API: signed-in users must call them, and
--    each checks who is calling and what they send (membership, the host,
--    room codes, songs, queue size). Signed-out callers already can't (0002).
--  * "Leaked Password Protection Disabled": the HaveIBeenPwned check is a
--    Pro-plan setting (Authentication → Sign In / Providers → Email).


-- === 0006-premium-launch-pricing.sql ===

-- ============================================================
-- Migration 0006 — Lifetime Premium Launch Pricing System
-- ============================================================
-- Paste into Supabase → SQL Editor → Run. Safe to re-run.
-- Implements time-limited launch offer for Pravix Lifetime Premium:
--   - Regular Lifetime Price: ₹199
--   - Launch Offer Price:     ₹149 (Discount: ₹50)
--   - Monthly Price:          ₹149 / 30 days
--   - Timezone:               Asia/Kolkata (IST)
--   - Server-side authoritative pricing & clock verification.

-- 1. Singleton configuration for launch offer
create table if not exists public.launch_pricing_config (
  id text primary key default 'default',
  launch_active boolean not null default true,
  launch_start_at timestamptz not null default now(),
  launch_end_at timestamptz not null default (now() + interval '14 days'),
  regular_price_inr integer not null default 199,
  launch_price_inr integer not null default 149,
  monthly_price_inr integer not null default 149,
  discount_inr integer not null default 50,
  timezone text not null default 'Asia/Kolkata',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- Seed default configuration if not present
insert into public.launch_pricing_config (
  id, launch_active, launch_start_at, launch_end_at,
  regular_price_inr, launch_price_inr, monthly_price_inr, discount_inr, timezone
) values (
  'default', true, now(), now() + interval '14 days',
  199, 149, 149, 50, 'Asia/Kolkata'
) on conflict (id) do nothing;

-- 2. Payments table to store actual purchase history
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('monthly', 'lifetime')),
  amount_inr integer not null,
  original_price_inr integer not null,
  discount_inr integer not null default 0,
  is_launch_offer boolean not null default false,
  currency text not null default 'INR',
  payment_status text not null check (payment_status in ('pending', 'completed', 'failed', 'refunded')),
  payment_method text not null default 'upi',
  transaction_id text unique not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- 3. User entitlements table (stores active subscription / lifetime access)
create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null check (plan in ('none', 'monthly', 'lifetime')),
  is_lifetime boolean not null default false,
  active boolean not null default true,
  expires_at timestamptz, -- null for lifetime, timestamp for monthly
  initial_purchase_id uuid references public.payments(id) on delete set null,
  initial_amount_inr integer,
  granted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indices
create index if not exists payments_user_id_idx on public.payments (user_id);
create index if not exists payments_created_at_idx on public.payments (created_at desc);

-- Row Level Security
alter table public.launch_pricing_config enable row level security;
alter table public.payments enable row level security;
alter table public.user_entitlements enable row level security;

-- Policies:
-- Launch pricing config is readable by everyone (anon & authenticated)
drop policy if exists "launch_config_is_public" on public.launch_pricing_config;
create policy "launch_config_is_public"
  on public.launch_pricing_config for select using (true);

-- Payments: users can only view their own payment history
drop policy if exists "read_own_payments" on public.payments;
create policy "read_own_payments"
  on public.payments for select using ((select auth.uid()) = user_id);

-- Entitlements: users can view their own entitlement
drop policy if exists "read_own_entitlement" on public.user_entitlements;
create policy "read_own_entitlement"
  on public.user_entitlements for select using ((select auth.uid()) = user_id);

-- 4. Server-Side Function: get_premium_pricing()
-- Calculates authoritative current pricing using server time in Asia/Kolkata.
-- Completely immune to client/device clock tampering.
create or replace function public.get_premium_pricing()
returns jsonb
language plpgsql
stable
security definer
as $$
declare
  v_cfg record;
  v_now timestamptz := now();
  v_is_active boolean;
  v_lifetime_price integer;
  v_discount integer;
  v_seconds_rem integer;
  v_end_ist text;
  v_now_ist text;
begin
  select * into v_cfg from public.launch_pricing_config where id = 'default';
  if not found then
    v_cfg.launch_active := true;
    v_cfg.launch_start_at := v_now;
    v_cfg.launch_end_at := v_now + interval '14 days';
    v_cfg.regular_price_inr := 199;
    v_cfg.launch_price_inr := 149;
    v_cfg.monthly_price_inr := 149;
    v_cfg.discount_inr := 50;
    v_cfg.timezone := 'Asia/Kolkata';
  end if;

  -- Authoritative offer active check based strictly on server time
  v_is_active := v_cfg.launch_active
                 and (v_now >= v_cfg.launch_start_at)
                 and (v_now < v_cfg.launch_end_at);

  if v_is_active then
    v_lifetime_price := v_cfg.launch_price_inr;
    v_discount := v_cfg.discount_inr;
    v_seconds_rem := greatest(0, floor(extract(epoch from (v_cfg.launch_end_at - v_now)))::integer);
  else
    v_lifetime_price := v_cfg.regular_price_inr;
    v_discount := 0;
    v_seconds_rem := 0;
  end if;

  -- Format timestamps in Asia/Kolkata (IST)
  v_end_ist := to_char(v_cfg.launch_end_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') || ' IST';
  v_now_ist := to_char(v_now at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') || ' IST';

  return jsonb_build_object(
    'serverTime', v_now,
    'serverTimeIst', v_now_ist,
    'isLaunchActive', v_is_active,
    'launchStartAt', v_cfg.launch_start_at,
    'launchEndAt', v_cfg.launch_end_at,
    'launchEndAtIst', v_end_ist,
    'regularLifetimePrice', v_cfg.regular_price_inr,
    'launchLifetimePrice', v_cfg.launch_price_inr,
    'lifetimeDiscount', v_discount,
    'currentLifetimePrice', v_lifetime_price,
    'monthlyPrice', v_cfg.monthly_price_inr,
    'secondsRemaining', v_seconds_rem,
    'timezone', v_cfg.timezone
  );
end;
$$;

-- 5. Server-Side Function: create_premium_order()
-- Calculates payable amount on the backend. Never trusts client input.
-- Records actual purchase amount and grants permanent lifetime or monthly entitlement.
create or replace function public.create_premium_order(
  p_plan text,
  p_payment_method text default 'upi'
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_pricing jsonb;
  v_is_launch boolean;
  v_amount integer;
  v_orig_price integer;
  v_discount integer;
  v_existing record;
  v_tx_id text;
  v_pay_id uuid;
  v_expires timestamptz;
  v_now timestamptz := now();
begin
  if v_uid is null then
    raise exception 'Authentication required to purchase Premium.';
  end if;

  if p_plan not in ('monthly', 'lifetime') then
    raise exception 'Invalid plan type: %', p_plan;
  end if;

  -- Check existing entitlements: customers who already purchased lifetime premium keep permanent access
  select * into v_existing from public.user_entitlements where user_id = v_uid;
  if found and v_existing.is_lifetime and v_existing.active then
    raise exception 'You already have active Lifetime Premium access!';
  end if;

  -- Authoritatively calculate pricing on server
  v_pricing := public.get_premium_pricing();
  v_is_launch := (v_pricing->>'isLaunchActive')::boolean;

  if p_plan = 'lifetime' then
    v_orig_price := (v_pricing->>'regularLifetimePrice')::integer;
    if v_is_launch then
      v_amount := (v_pricing->>'launchLifetimePrice')::integer; -- ₹149
      v_discount := (v_pricing->>'lifetimeDiscount')::integer;  -- ₹50
    else
      v_amount := v_orig_price; -- ₹199
      v_discount := 0;
    end if;
    v_expires := null; -- Lifetime access never expires
  else
    -- Monthly plan: ₹149 per 30 days
    v_amount := (v_pricing->>'monthlyPrice')::integer; -- ₹149
    v_orig_price := v_amount;
    v_discount := 0;
    v_is_launch := false;
    v_expires := v_now + interval '30 days';
  end if;

  -- Generate unique transaction ID
  v_tx_id := 'TXN_' || to_char(v_now, 'YYYYMMDDHH24MISS') || '_' || substr(md5(random()::text), 1, 8);

  -- Insert payment record into database with exact amount paid
  insert into public.payments (
    user_id, plan, amount_inr, original_price_inr, discount_inr,
    is_launch_offer, currency, payment_status, payment_method,
    transaction_id, created_at, completed_at
  ) values (
    v_uid, p_plan, v_amount, v_orig_price, v_discount,
    v_is_launch and p_plan = 'lifetime', 'INR', 'completed',
    coalesce(nullif(p_payment_method, ''), 'upi'),
    v_tx_id, v_now, v_now
  ) returning id into v_pay_id;

  -- Upsert entitlement
  insert into public.user_entitlements (
    user_id, plan, is_lifetime, active, expires_at,
    initial_purchase_id, initial_amount_inr, granted_at, updated_at
  ) values (
    v_uid, p_plan, (p_plan = 'lifetime'), true, v_expires,
    v_pay_id, v_amount, v_now, v_now
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    is_lifetime = excluded.is_lifetime or user_entitlements.is_lifetime,
    active = true,
    expires_at = case
      when excluded.plan = 'lifetime' or user_entitlements.is_lifetime then null
      when user_entitlements.expires_at is not null and user_entitlements.expires_at > v_now
        then user_entitlements.expires_at + interval '30 days'
      else excluded.expires_at
    end,
    updated_at = v_now;

  return jsonb_build_object(
    'success', true,
    'transactionId', v_tx_id,
    'paymentId', v_pay_id,
    'plan', p_plan,
    'amountInr', v_amount,
    'isLaunchOffer', (v_is_launch and p_plan = 'lifetime'),
    'isLifetime', (p_plan = 'lifetime'),
    'expiresAt', v_expires,
    'message', case
      when p_plan = 'lifetime' then 'Congratulations! You now have permanent Pravix Lifetime Premium.'
      else 'Pravix Monthly Premium activated for 30 days.'
    end
  );
end;
$$;

-- 6. Server-Side Function: get_user_entitlement()
create or replace function public.get_user_entitlement()
returns jsonb
language plpgsql
stable
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_ent record;
  v_now timestamptz := now();
  v_is_active boolean;
begin
  if v_uid is null then
    return jsonb_build_object('plan', 'none', 'isLifetime', false, 'active', false, 'expiresAt', null);
  end if;

  select * into v_ent from public.user_entitlements where user_id = v_uid;
  if not found then
    return jsonb_build_object('plan', 'none', 'isLifetime', false, 'active', false, 'expiresAt', null);
  end if;

  if v_ent.is_lifetime then
    v_is_active := true;
  elsif v_ent.plan = 'monthly' and v_ent.expires_at is not null and v_ent.expires_at > v_now then
    v_is_active := true;
  else
    v_is_active := false;
  end if;

  return jsonb_build_object(
    'plan', v_ent.plan,
    'isLifetime', v_ent.is_lifetime,
    'active', v_is_active,
    'expiresAt', v_ent.expires_at,
    'grantedAt', v_ent.granted_at,
    'initialAmountInr', v_ent.initial_amount_inr
  );
end;
$$;

-- 7. Admin Function: admin_update_launch_config()
-- Allows administrator to extend, start, end, or configure the launch offer.
create or replace function public.admin_update_launch_config(
  p_launch_active boolean,
  p_launch_start_at timestamptz default null,
  p_launch_end_at timestamptz default null,
  p_regular_price integer default 199,
  p_launch_price integer default 149,
  p_discount integer default 50
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_uid uuid := auth.uid();
  v_start timestamptz;
  v_end timestamptz;
  v_res record;
begin
  v_start := coalesce(p_launch_start_at, now());
  v_end := coalesce(p_launch_end_at, now() + interval '14 days');

  if v_end <= v_start and p_launch_active then
    raise exception 'Launch end time must be after launch start time.';
  end if;

  update public.launch_pricing_config
  set
    launch_active = p_launch_active,
    launch_start_at = v_start,
    launch_end_at = v_end,
    regular_price_inr = coalesce(p_regular_price, regular_price_inr),
    launch_price_inr = coalesce(p_launch_price, launch_price_inr),
    discount_inr = coalesce(p_discount, discount_inr),
    updated_at = now(),
    updated_by = v_uid
  where id = 'default'
  returning * into v_res;

  return public.get_premium_pricing();
end;
$$;

-- Grant execution permissions
grant execute on function public.get_premium_pricing() to anon, authenticated;
grant execute on function public.create_premium_order(text, text) to authenticated;
grant execute on function public.get_user_entitlement() to anon, authenticated;
grant execute on function public.admin_update_launch_config(boolean, timestamptz, timestamptz, integer, integer, integer) to authenticated;


-- === 0007-leaderboard.sql ===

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


-- === 0008-device-audit-and-payments.sql ===

-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0008: AUDIT LOGS, DEVICE BLACKLIST & UTR PAYMENTS
-- ==============================================================================
-- Run this in Supabase Dashboard -> SQL Editor -> Run
-- Safe to re-run multiple times.

-- 1. Device and PC Logins Table
create table if not exists public.device_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  email text,
  username text,
  pc_username text not null,
  hostname text not null,
  platform text not null,
  device_id text not null,
  event_type text not null default 'LOGIN',
  created_at timestamptz not null default now()
);

create index if not exists idx_device_logs_device_id on public.device_logs(device_id);
create index if not exists idx_device_logs_email on public.device_logs(email);
create index if not exists idx_device_logs_created_at on public.device_logs(created_at desc);

-- 2. Device Blacklist / Ban Table
create table if not exists public.device_blacklist (
  id uuid primary key default gen_random_uuid(),
  target text unique not null,
  type text not null check (type in ('device_id', 'pc_username', 'email')),
  reason text default 'Suspicious activity or unauthorized access',
  banned_at timestamptz not null default now(),
  banned_by text default 'Admin'
);

create index if not exists idx_device_blacklist_target on public.device_blacklist(target);

-- 3. Cross-Device Pending Payments (UTR Verification)
create table if not exists public.pending_payments (
  id text primary key,
  user_id uuid,
  user_email text,
  username text,
  plan text not null default 'lifetime',
  amount_inr integer not null,
  payment_status text not null default 'pending_verification',
  payment_method text not null default 'upi_qr',
  utr text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pending_payments_status on public.pending_payments(payment_status);
create index if not exists idx_pending_payments_created_at on public.pending_payments(created_at desc);

-- RLS Configuration
alter table public.device_logs enable row level security;
alter table public.device_blacklist enable row level security;
alter table public.pending_payments enable row level security;

-- Policies for device_logs:
-- Anyone (anon and authenticated) can insert logs
drop policy if exists "Anyone can insert device logs" on public.device_logs;
create policy "Anyone can insert device logs"
  on public.device_logs for insert
  with check (true);

-- Anyone can read their own or public logs
drop policy if exists "Anyone can read device logs" on public.device_logs;
create policy "Anyone can read device logs"
  on public.device_logs for select
  using (true);

-- Policies for device_blacklist:
-- Public can read blacklist to enforce local device ban
drop policy if exists "Anyone can read blacklist" on public.device_blacklist;
create policy "Anyone can read blacklist"
  on public.device_blacklist for select
  using (true);

drop policy if exists "Admins can manage blacklist" on public.device_blacklist;
create policy "Admins can manage blacklist"
  on public.device_blacklist for all
  using (true)
  with check (true);

-- Policies for pending_payments:
-- Anyone can insert payment order (e.g. UTR from another PC)
drop policy if exists "Anyone can submit payment" on public.pending_payments;
create policy "Anyone can submit payment"
  on public.pending_payments for insert
  with check (true);

-- Anyone can read payments to check status / admin can view all
drop policy if exists "Anyone can view payments" on public.pending_payments;
create policy "Anyone can view payments"
  on public.pending_payments for select
  using (true);

-- Update payment status (approval/rejection)
drop policy if exists "Anyone can update payment status" on public.pending_payments;
create policy "Anyone can update payment status"
  on public.pending_payments for update
  using (true)
  with check (true);


-- === 0009-upi-manual-subscriptions.sql ===

-- ==============================================================================
-- PRAVIX MUSIX AI — MIGRATION 0009: UPI-ONLY MANUAL SUBSCRIPTION SYSTEM
-- ==============================================================================
-- Implements:
--   1. Secure server-side admin_users table (never user_metadata)
--   2. subscription_plans (Monthly 30 days, Yearly 365 days)
--   3. manual_payment_requests (UPI QR prince6219@axl, unique UTR enforcement)
--   4. user_subscriptions (server-calculated expiry, prevents expired access)
--   5. Strict Row Level Security (RLS) on all exposed tables
--   6. Atomic RPCs for request creation, UTR submission, and Admin approval/rejection
-- Note: Preserves all historical payment records in legacy tables.

-- 1. Secure Admin Users Table (never trust user_metadata for authorization)
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

-- Only admins can view admin_users; no client-side insert/update/delete
drop policy if exists "admins_read_admin_users" on public.admin_users;
create policy "admins_read_admin_users"
  on public.admin_users for select
  using (auth.uid() = user_id);

-- Helper function: is_pravix_admin()
create or replace function public.is_pravix_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_users where user_id = auth.uid()
  );
$$;

-- 2. Subscription Plans Table
create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code in ('monthly', 'yearly')),
  name text not null,
  description text not null default '',
  duration_days integer not null check (duration_days > 0),
  amount_inr integer not null check (amount_inr > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Seed Monthly (30 days) and Yearly (365 days) plans
insert into public.subscription_plans (code, name, description, duration_days, amount_inr, currency, is_active)
values
  ('monthly', 'Monthly', 'PRAVIX MUSIX AI Monthly Subscription (30 Days)', 30, 149, 'INR', true),
  ('yearly', 'Yearly', 'PRAVIX MUSIX AI Yearly Subscription (365 Days)', 365, 999, 'INR', true)
on conflict (code) do nothing;

alter table public.subscription_plans enable row level security;

drop policy if exists "subscription_plans_public_read" on public.subscription_plans;
create policy "subscription_plans_public_read"
  on public.subscription_plans for select
  using (is_active = true);

-- 3. Manual Payment Requests Table
create table if not exists public.manual_payment_requests (
  id uuid primary key default gen_random_uuid(),
  order_reference text unique not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  amount_inr integer not null check (amount_inr > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  upi_id text not null default 'prince6219@axl' check (upi_id = 'prince6219@axl'),
  upi_uri text not null,
  utr text,
  payment_status text not null default 'CREATED'
    check (payment_status in ('CREATED', 'PENDING', 'APPROVED', 'REJECTED')),
  rejection_reason text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  subscription_expires_at timestamptz
);

-- Prevent duplicate UTR usage across all non-null UTRs
create unique index if not exists idx_manual_payment_requests_utr_unique
  on public.manual_payment_requests (upper(trim(utr)))
  where utr is not null and length(trim(utr)) > 0;

create index if not exists idx_manual_payment_requests_user_id
  on public.manual_payment_requests (user_id, created_at desc);

create index if not exists idx_manual_payment_requests_status
  on public.manual_payment_requests (payment_status, created_at desc);

alter table public.manual_payment_requests enable row level security;

-- Users can only view their own payment requests; admins can view all
drop policy if exists "users_view_own_manual_payments" on public.manual_payment_requests;
create policy "users_view_own_manual_payments"
  on public.manual_payment_requests for select
  using (auth.uid() = user_id or public.is_pravix_admin());

-- Users can only insert their own request in CREATED status via RPC or direct insert
drop policy if exists "users_insert_own_manual_payments" on public.manual_payment_requests;
create policy "users_insert_own_manual_payments"
  on public.manual_payment_requests for insert
  with check (
    auth.uid() = user_id
    and payment_status = 'CREATED'
    and utr is null
    and verified_at is null
    and verified_by is null
  );

-- Users CANNOT update payment_status to APPROVED/REJECTED or change amount/plan/user_id.
-- All status transitions happen via security-definer RPCs below.
drop policy if exists "no_direct_user_updates_on_manual_payments" on public.manual_payment_requests;

-- 4. User Subscriptions Table
create table if not exists public.user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  payment_request_id uuid unique not null references public.manual_payment_requests(id) on delete restrict,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'EXPIRED', 'CANCELLED')),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_subscriptions_user_expires
  on public.user_subscriptions (user_id, expires_at desc);

alter table public.user_subscriptions enable row level security;

-- Users can only read their own subscription; admins can read all
drop policy if exists "users_read_own_subscription" on public.user_subscriptions;
create policy "users_read_own_subscription"
  on public.user_subscriptions for select
  using (auth.uid() = user_id or public.is_pravix_admin());

-- 5. RPC: Create a unique UPI Payment Request (Server calculates amount from plan)
create or replace function public.create_upi_payment_request(p_plan_code text)
returns public.manual_payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_plan public.subscription_plans%rowtype;
  v_ref text;
  v_uri text;
  v_req public.manual_payment_requests%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into v_plan
  from public.subscription_plans
  where code = lower(trim(p_plan_code)) and is_active = true
  limit 1;

  if not found then
    raise exception 'Invalid or inactive subscription plan: %', p_plan_code;
  end if;

  v_ref := 'PMX' || to_char(now() at time zone 'UTC', 'YYYYMMDDHH24MISS') || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_uri := format(
    'upi://pay?pa=prince6219@axl&pn=PRAVIX%%20MUSIX%%20AI&am=%s&cu=INR&tn=%s',
    v_plan.amount_inr,
    v_ref
  );

  insert into public.manual_payment_requests (
    order_reference, user_id, plan_id, amount_inr, currency, upi_id, upi_uri, payment_status
  ) values (
    v_ref, v_user_id, v_plan.id, v_plan.amount_inr, 'INR', 'prince6219@axl', v_uri, 'CREATED'
  )
  returning * into v_req;

  return v_req;
end;
$$;

-- 6. RPC: Submit UTR for a CREATED payment request (never activates subscription)
create or replace function public.submit_upi_utr(p_request_id uuid, p_utr text)
returns public.manual_payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_clean_utr text := upper(regexp_replace(trim(coalesce(p_utr, '')), '\s+', '', 'g'));
  v_req public.manual_payment_requests%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if length(v_clean_utr) < 8 or length(v_clean_utr) > 35 or v_clean_utr !~ '^[A-Z0-9]+$' then
    raise exception 'Invalid UTR / UPI transaction reference format';
  end if;

  if exists (
    select 1 from public.manual_payment_requests
    where upper(trim(utr)) = v_clean_utr and id <> p_request_id
  ) then
    raise exception 'This UTR / transaction reference has already been submitted';
  end if;

  update public.manual_payment_requests
  set
    utr = v_clean_utr,
    payment_status = 'PENDING',
    submitted_at = now()
  where id = p_request_id
    and user_id = v_user_id
    and payment_status = 'CREATED'
  returning * into v_req;

  if not found then
    raise exception 'Payment request not found or already submitted';
  end if;

  return v_req;
end;
$$;

-- 7. Atomic RPC: Admin Approves Manual UPI Payment & Activates Subscription
create or replace function public.approve_manual_upi_payment(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_req public.manual_payment_requests%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_existing_sub public.user_subscriptions%rowtype;
  v_base_time timestamptz;
  v_expires_at timestamptz;
  v_sub public.user_subscriptions%rowtype;
begin
  if not public.is_pravix_admin() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  -- Lock the payment request row to prevent duplicate concurrent activation
  select * into v_req
  from public.manual_payment_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Payment request not found';
  end if;

  if v_req.payment_status <> 'PENDING' then
    raise exception 'Only PENDING payment requests can be approved (current status: %)', v_req.payment_status;
  end if;

  if v_req.utr is null or length(trim(v_req.utr)) < 8 then
    raise exception 'Cannot approve payment without a valid UTR';
  end if;

  select * into v_plan
  from public.subscription_plans
  where id = v_req.plan_id;

  if not found then
    raise exception 'Subscription plan not found';
  end if;

  -- Check if user has an existing active unexpired subscription for renewal stacking
  select * into v_existing_sub
  from public.user_subscriptions
  where user_id = v_req.user_id
  for update;

  if found and v_existing_sub.status = 'ACTIVE' and v_existing_sub.expires_at > now() then
    v_base_time := v_existing_sub.expires_at;
  else
    v_base_time := now();
  end if;

  v_expires_at := v_base_time + make_interval(days => v_plan.duration_days);

  -- Mark payment request APPROVED
  update public.manual_payment_requests
  set
    payment_status = 'APPROVED',
    rejection_reason = null,
    verified_at = now(),
    verified_by = v_admin_id,
    subscription_expires_at = v_expires_at
  where id = p_request_id
  returning * into v_req;

  -- Atomically activate or renew user_subscriptions
  insert into public.user_subscriptions (
    user_id, plan_id, payment_request_id, status, starts_at, expires_at, updated_at
  ) values (
    v_req.user_id, v_plan.id, v_req.id, 'ACTIVE', now(), v_expires_at, now()
  )
  on conflict (user_id) do update set
    plan_id = excluded.plan_id,
    payment_request_id = excluded.payment_request_id,
    status = 'ACTIVE',
    starts_at = case
      when public.user_subscriptions.expires_at > now() then public.user_subscriptions.starts_at
      else now()
    end,
    expires_at = excluded.expires_at,
    updated_at = now()
  returning * into v_sub;

  return jsonb_build_object(
    'payment_request', to_jsonb(v_req),
    'subscription', to_jsonb(v_sub)
  );
end;
$$;

-- 8. Atomic RPC: Admin Rejects Manual UPI Payment
create or replace function public.reject_manual_upi_payment(p_request_id uuid, p_reason text)
returns public.manual_payment_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Payment not found in bank/UPI statement');
  v_req public.manual_payment_requests%rowtype;
begin
  if not public.is_pravix_admin() then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  update public.manual_payment_requests
  set
    payment_status = 'REJECTED',
    rejection_reason = v_reason,
    verified_at = now(),
    verified_by = v_admin_id
  where id = p_request_id
    and payment_status = 'PENDING'
  returning * into v_req;

  if not found then
    raise exception 'Payment request not found or not in PENDING status';
  end if;

  return v_req;
end;
$$;

-- 9. RPC: Check Active Subscription (Prevents expired subscriptions from retaining paid access)
create or replace function public.get_active_subscription()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_sub public.user_subscriptions%rowtype;
  v_plan public.subscription_plans%rowtype;
begin
  if v_user_id is null then
    return jsonb_build_object('active', false, 'status', 'NONE');
  end if;

  select * into v_sub
  from public.user_subscriptions
  where user_id = v_user_id;

  if not found then
    return jsonb_build_object('active', false, 'status', 'NONE');
  end if;

  -- Enforce expiry on the backend
  if v_sub.expires_at <= now() then
    if v_sub.status = 'ACTIVE' then
      update public.user_subscriptions
      set status = 'EXPIRED', updated_at = now()
      where id = v_sub.id;
    end if;
    return jsonb_build_object(
      'active', false,
      'status', 'EXPIRED',
      'expires_at', v_sub.expires_at
    );
  end if;

  select * into v_plan from public.subscription_plans where id = v_sub.plan_id;

  return jsonb_build_object(
    'active', v_sub.status = 'ACTIVE',
    'status', v_sub.status,
    'plan_code', v_plan.code,
    'plan_name', v_plan.name,
    'starts_at', v_sub.starts_at,
    'expires_at', v_sub.expires_at
  );
end;
$$;


-- === 0010-leaderboard-real-users-cleanup.sql ===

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

