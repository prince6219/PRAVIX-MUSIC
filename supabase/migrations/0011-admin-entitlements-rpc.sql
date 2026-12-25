-- ==============================================================================
-- PRAVIX MUSIC - MIGRATION 0011: ADMIN ENTITLEMENTS & VIP UPGRADE/DEGRADE RPC
-- ==============================================================================
-- Fixes RLS 42501 when Admin upgrades/degrades users or approves UPI payments.
-- Run once in Supabase SQL Editor -> + New query -> Run.

-- 1. Allow Admin to read all user_entitlements rows in Admin -> Users & Plans
drop policy if exists "admin_read_all_entitlements" on public.user_entitlements;
create policy "admin_read_all_entitlements"
  on public.user_entitlements for select
  using (
    (select auth.uid()) = user_id
    or lower(coalesce(auth.jwt()->>'email', '')) in ('prince.kumar.dev.in@gmail.com', 'prince12kumarixc@gmail.com')
    or exists (select 1 from public.admin_users where user_id = auth.uid())
  );

-- 2. Secure SECURITY DEFINER RPC for Admin to Upgrade or Degrade any user's plan
create or replace function public.admin_set_user_entitlement(
  p_target_user_id uuid,
  p_plan text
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
  v_is_vip boolean := (lower(trim(coalesce(p_plan, 'none'))) = 'lifetime');
begin
  -- Verify caller is Admin (by JWT email, admin_users table, or profiles.username)
  if v_caller_email in ('prince.kumar.dev.in@gmail.com', 'prince12kumarixc@gmail.com') then
    v_is_admin := true;
  elsif exists (select 1 from public.admin_users where user_id = v_caller_id) then
    v_is_admin := true;
  elsif exists (select 1 from public.profiles where id = v_caller_id and lower(username) in ('prince', 'admin')) then
    v_is_admin := true;
  end if;

  if not v_is_admin then
    raise exception 'Unauthorized: Admin privileges required';
  end if;

  insert into public.user_entitlements (
    user_id, plan, is_lifetime, active, expires_at, granted_at, updated_at
  ) values (
    p_target_user_id,
    case when v_is_vip then 'lifetime' else 'none' end,
    v_is_vip,
    v_is_vip,
    null,
    now(),
    now()
  )
  on conflict (user_id) do update set
    plan = excluded.plan,
    is_lifetime = excluded.is_lifetime,
    active = excluded.active,
    expires_at = null,
    granted_at = case when v_is_vip then now() else public.user_entitlements.granted_at end,
    updated_at = now();

  -- Sync leaderboard VIP crown badge if user exists in listening_leaderboard
  update public.listening_leaderboard
     set is_premium = v_is_vip,
         updated_at = now()
   where user_id = p_target_user_id;

  return jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'plan', case when v_is_vip then 'lifetime' else 'none' end,
    'active', v_is_vip
  );
end;
$$;

grant execute on function public.admin_set_user_entitlement(uuid, text) to authenticated;
