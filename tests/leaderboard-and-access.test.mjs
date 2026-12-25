/**
 * Tests for:
 *   1. Admin access restriction to prince.kumar.dev.in@gmail.com
 *   2. Download restriction for non-premium users
 *   3. Leaderboard competition scoring & PostgreSQL 0007 migration
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { isAdminSession, ADMIN_EMAIL } from "../.test-build/session.mjs";
import {
  OFFICIAL_UPI_ID,
  OFFICIAL_PAYEE_NAME,
  createPremiumOrder,
  getPaymentHistory,
  approvePaymentOrder,
  rejectPaymentOrder,
  getAllPaymentsAdmin,
  getUserEntitlement,
} from "../.test-build/premium.mjs";

test("Requirement 1: Admin button/access restricted strictly to prince.kumar.dev.in@gmail.com", () => {
  assert.equal(ADMIN_EMAIL, "prince.kumar.dev.in@gmail.com");

  // Valid admin
  assert.equal(isAdminSession({ email: "prince.kumar.dev.in@gmail.com" }), true);
  assert.equal(isAdminSession({ email: "PRINCE.KUMAR.DEV.IN@GMAIL.COM" }), true); // Case-insensitive
  assert.equal(isAdminSession({ email: "  prince.kumar.dev.in@gmail.com  " }), true); // Trimmed

  // Non-admins
  assert.equal(isAdminSession({ email: "user@example.com" }), false);
  assert.equal(isAdminSession({ email: "admin@pravix.com" }), false);
  assert.equal(isAdminSession({ email: null }), false);
  assert.equal(isAdminSession(undefined), false);
  assert.equal(isAdminSession({}), false);
});

test("Requirement 3: PostgreSQL Migration 0007 Leaderboard Schema & RPCs in PGlite", async () => {
  const db = new PGlite();

  // Mock auth and profiles schema
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

    create table public.profiles (
      id uuid primary key references auth.users(id),
      username text not null unique
    );
    create table public.display_names (
      user_id uuid primary key references auth.users(id),
      display_name text not null
    );
  `);

  const USER_1 = "11111111-1111-4111-8111-111111111111";
  const USER_2 = "22222222-2222-4222-8222-222222222222";

  await db.query("insert into auth.users (id) values ($1), ($2)", [USER_1, USER_2]);
  await db.query("insert into public.profiles (id, username) values ($1, 'listener_one'), ($2, 'listener_two')", [USER_1, USER_2]);
  await db.query("insert into public.display_names (user_id, display_name) values ($1, 'Player One'), ($2, 'Player Two')", [USER_1, USER_2]);

  // Load migration 0007
  const migration0007 = readFileSync(new URL("../supabase/migrations/0007-leaderboard.sql", import.meta.url), "utf8");
  await db.exec(migration0007);

  // 1. Record plays as User 1 (Non-premium, 180 seconds heard -> 10 + 3 = 13 points)
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [USER_1]);
  const res1 = await db.query("select public.record_listen_stats(180, false) as s");
  const s1 = res1.rows[0].s;
  assert.equal(s1.success, true);
  assert.equal(s1.points, 13);
  assert.equal(s1.tracksPlayed, 1);
  assert.equal(s1.secondsListened, 180);
  assert.equal(s1.rank, 1);

  // 2. Record plays as User 2 (Premium member with 1.5x boost: 180s -> (10 + 3) * 1.5 = 20 points)
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [USER_2]);
  const res2 = await db.query("select public.record_listen_stats(180, true) as s");
  const s2 = res2.rows[0].s;
  assert.equal(s2.success, true);
  assert.equal(s2.points, 20); // 20 XP due to 1.5x boost
  assert.equal(s2.rank, 1, "User 2 with 20 points must now be rank #1");

  // 3. User 1 ranks #2 now
  const lb = await db.query("select * from public.get_leaderboard(10)");
  assert.equal(lb.rows.length, 2);
  assert.equal(lb.rows[0].user_id, USER_2);
  assert.equal(lb.rows[0].points, 20);
  assert.equal(lb.rows[0].is_premium, true);
  assert.equal(lb.rows[1].user_id, USER_1);
  assert.equal(lb.rows[1].points, 13);
});

test("Requirement: UPI Payment Gateway with prince6219@axl & Admin Approval", async () => {
  assert.equal(OFFICIAL_UPI_ID, "prince6219@axl");
  assert.equal(OFFICIAL_PAYEE_NAME, "PRAVIX MUSIC");

  // Create payment order with UTR
  const testUtr = "431289456123";
  const order = await createPremiumOrder("lifetime", "upi", {
    utr: testUtr,
    upiId: OFFICIAL_UPI_ID,
  });

  assert.equal(order.success, true);
  assert.equal(order.payment.upiId, "prince6219@axl");
  assert.equal(order.payment.utr, testUtr);
  assert.equal(order.payment.transactionId, `UPI_UTR_${testUtr}`);
  assert.equal(order.entitlement.isLifetime, true);
  assert.equal(order.entitlement.active, true);

  // Admin approval of payment order
  const approveRes = await approvePaymentOrder(order.payment.id);
  assert.equal(approveRes.success, true);

  // Verify non-existent payment ID rejection throws not found
  await assert.rejects(
    rejectPaymentOrder("non_existent_id"),
    /not found/,
    "Rejecting non-existent payment must throw"
  );

  // Admin rejection of payment
  const rejRes = await rejectPaymentOrder(order.payment.id, "Invalid UTR reference");
  assert.equal(rejRes.success, true);

  // Subsequent purchase by existing lifetime member rejected
  await assert.rejects(
    createPremiumOrder("lifetime", "upi", { utr: testUtr, upiId: OFFICIAL_UPI_ID }),
    /already have active Lifetime Premium|already been submitted/
  );
});

test("Admin 3x Leaderboard Multiplier: 1 track / 4 min -> 3 tracks / 12 min / 3x XP for Admin, 1x for normal users", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const db = new PGlite();

  await db.exec(`
    do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
    create schema if not exists auth;
    create table auth.users (id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table public.profiles (id uuid primary key, username text);
    create table public.display_names (user_id uuid primary key, name text);
    create table public.user_entitlements (user_id uuid primary key, active boolean default false);
    create table public.listening_leaderboard (
      user_id uuid primary key, username text, display_name text, avatar_color text, avatar_letter text,
      tracks_played integer default 0, seconds_listened bigint default 0, points bigint default 0,
      is_premium boolean default false, last_listened_at timestamptz, updated_at timestamptz
    );
    create or replace function public.reset_weekly_leaderboard_if_needed() returns void language sql as $$ select; $$;
    create or replace function public.is_pravix_admin_strict() returns boolean language sql stable as $$
      select lower(coalesce(current_setting('request.jwt.claim.email', true), '')) in ('prince.kumar.dev.in@gmail.com', 'prince12kumarixc@gmail.com');
    $$;
  `);

  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "20261209031000_admin_3x_leaderboard_multiplier.sql"),
    "utf8"
  );
  await db.exec(sql);

  const adminId = "cde9bed1-9a36-4744-9c20-68126d92eddf";
  const userId = "11111111-1111-4111-8111-111111111111";
  await db.query(`insert into auth.users (id, email) values ($1, 'prince.kumar.dev.in@gmail.com'), ($2, 'user@gmail.com')`, [adminId, userId]);
  await db.query(`insert into public.profiles (id, username) values ($1, 'prince6219'), ($2, 'listener')`, [adminId, userId]);
  await db.query(`insert into public.user_entitlements (user_id, active) values ($1, true), ($2, true)`, [adminId, userId]);

  // Admin listens to 1 song for 4 minutes (240s) -> 3 tracks, 720s (12 min), 3x XP (21 * 3 = 63)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [adminId]);
  await db.query(`select set_config('request.jwt.claim.email', 'prince.kumar.dev.in@gmail.com', false)`);
  const adminRes = await db.query(`select public.record_listen_stats(240, true) as res`);
  assert.equal(adminRes.rows[0].res.tracksPlayed, 3);
  assert.equal(adminRes.rows[0].res.secondsListened, 720);
  assert.equal(adminRes.rows[0].res.earnedPoints, 63);

  // Second 4-min listen increments by +3 tracks, +720s, +63 XP -> 6 tracks, 1440s (24 min), 126 XP
  const adminRes2 = await db.query(`select public.record_listen_stats(240, true) as res`);
  assert.equal(adminRes2.rows[0].res.tracksPlayed, 6);
  assert.equal(adminRes2.rows[0].res.secondsListened, 1440);
  assert.equal(adminRes2.rows[0].res.points, 126);

  // Normal VIP user listens to 1 song for 4 minutes (240s) -> 1 track, 240s (4 min), 21 XP
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await db.query(`select set_config('request.jwt.claim.email', 'user@gmail.com', false)`);
  const userRes = await db.query(`select public.record_listen_stats(240, true) as res`);
  assert.equal(userRes.rows[0].res.tracksPlayed, 1);
  assert.equal(userRes.rows[0].res.secondsListened, 240);
  assert.equal(userRes.rows[0].res.earnedPoints, 21);
});

test("Requirement 4: Leaderboard local fallback purges DEMO_SEED_USERNAMES bots and uses ensureClient for cloud fetch", () => {
  const lbSource = readFileSync(new URL("../electron/leaderboard.ts", import.meta.url), "utf8");
  assert.match(lbSource, /auth\.getClient\(\)\s*\?\?\s*auth\.ensureClient\(\)/);
  assert.match(lbSource, /if\s*\(isBotOrTestUsername\(entry\?\.username\)\)/);
  assert.match(lbSource, /Object\.values\(statsMap\)\.filter\(\(u\)\s*=>\s*!isBotOrTestUsername\(u\.username\)\)/);

  const sbSource = readFileSync(new URL("../electron/supabase.ts", import.meta.url), "utf8");
  assert.match(sbSource, /export function ensureClient\(\)/);
});

