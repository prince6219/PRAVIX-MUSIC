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
