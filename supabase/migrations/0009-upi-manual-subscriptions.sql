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
