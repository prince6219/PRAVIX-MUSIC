# Pravix Desktop — Cloud Accounts & Database Setup (Supabase)

Pravix Desktop provides seamless account management with three onboarding options: **Create Account** (Email/Password), **Continue with Google** (OAuth), or **Continue as Guest** (Fully offline with persistent local storage). 

When cloud accounts are enabled, playlists, liked tracks, listening streaks, and device audits sync to a managed PostgreSQL database powered by **Supabase**.

---

## 1. Project Creation & Credentials

1. Sign in to [Supabase](https://supabase.com) and create a new project.
2. Under **Project Settings → API**, copy your:
   - **Project URL** (`https://<project-ref>.supabase.co`)
   - **Anon / Public Key** (`eyJhbGciOi...`)
3. Supply these credentials to the client configuration in `src/lib/supabase.ts` or local `.env`.

---

## 2. Database Schema & Tables

Execute the complete SQL schema in Supabase **SQL Editor**:

```sql
-- 1. Profiles Table (Usernames & Metadata)
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  username text unique not null,
  full_name text,
  avatar_url text,
  is_premium boolean default false,
  vip_badge boolean default false,
  listening_points bigint default 0,
  streak_days int default 0,
  last_active timestamptz default now(),
  created_at timestamptz default now()
);

-- 2. User Data (Encrypted Cloud Library Backup)
create table if not exists public.user_data (
  user_id uuid references auth.users on delete cascade primary key,
  library jsonb default '{}'::jsonb,
  playlists jsonb default '[]'::jsonb,
  history jsonb default '[]'::jsonb,
  settings jsonb default '{}'::jsonb,
  updated_at timestamptz default now()
);

-- 3. Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.user_data enable row level security;

-- Profiles: Anyone can read, only owner can update
create policy "Public profiles are viewable by everyone" 
  on public.profiles for select using (true);

create policy "Users can update own profile" 
  on public.profiles for update using (auth.uid() = id);

-- User Data: Only owner can read and write
create policy "Users can view own data" 
  on public.user_data for select using (auth.uid() = user_id);

create policy "Users can update own data" 
  on public.user_data for all using (auth.uid() = user_id);
```

---

## 3. Real Accounts Leaderboard Query

To exclude bot accounts and only display authentic registered users in the Top 50 Leaderboard:

```sql
select 
  username, 
  listening_points, 
  streak_days, 
  vip_badge, 
  avatar_url 
from public.profiles
where username not like 'test_%' 
  and username not like 'bot_%'
  and listening_points > 0
order by listening_points desc
limit 50;
```

---

## 4. Google OAuth Configuration

1. In Supabase Dashboard, go to **Authentication → Providers → Google**.
2. Enable Google provider and input your **Client ID** and **Client Secret** from Google Cloud Console.
3. Add the redirect URL: `https://<project-ref>.supabase.co/auth/v1/callback`.
4. In Google Cloud Console OAuth consent screen, authorize the deep link callback `pravix://auth/callback`.
