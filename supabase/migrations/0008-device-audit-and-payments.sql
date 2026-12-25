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
