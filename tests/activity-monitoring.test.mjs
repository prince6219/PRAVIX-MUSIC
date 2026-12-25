import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import * as esbuild from "esbuild";

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations");

test("Activity Monitoring 0015: 7 events, VIP transitions, deletion history preservation, RLS, & Discord toggle", async () => {
  const db = new PGlite();

  // Minimal Supabase auth & prerequisite schema in PGlite
  await db.exec(`
    do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
    create schema if not exists auth;
    create table auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb default '{}'::jsonb,
      created_at timestamptz default now()
    );
    create table auth.sessions (id uuid default gen_random_uuid(), user_id uuid);
    create table auth.refresh_tokens (id serial, user_id text);

    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object(
        'email', coalesce(current_setting('request.jwt.claim.email', true), ''),
        'sub', coalesce(current_setting('request.jwt.claim.sub', true), '')
      );
    $$;

    create table public.profiles (id uuid primary key, username text unique);
    create table public.display_names (user_id uuid primary key, name text);
    create table public.user_data (user_id uuid, store_name text, payload jsonb, updated_at timestamptz);
    create table public.pending_payments (id text primary key, user_id uuid, user_email text, username text, plan text, amount_inr integer, payment_status text, utr text, created_at timestamptz default now(), updated_at timestamptz default now());
    create table public.device_logs (id serial primary key, user_id uuid, email text, username text, pc_username text, hostname text, platform text, device_id text, event_type text, created_at timestamptz default now());
    create table public.user_entitlements (
      user_id uuid primary key,
      plan text,
      is_lifetime boolean,
      active boolean,
      granted_at timestamptz,
      initial_amount_inr integer,
      updated_at timestamptz
    );
    create table public.listening_leaderboard (
      user_id uuid primary key,
      username text,
      display_name text,
      avatar_color text,
      avatar_letter text,
      tracks_played integer default 0,
      seconds_listened integer default 0,
      points bigint default 0,
      is_premium boolean default false,
      last_listened_at timestamptz,
      updated_at timestamptz
    );

    create or replace function public.is_pravix_admin_strict() returns boolean language sql stable as $$
      select lower(coalesce(current_setting('request.jwt.claim.email', true), '')) in (
        'prince.kumar.dev.in@gmail.com',
        'prince12kumarixc@gmail.com'
      );
    $$;
  `);

  const warnings = [];
  const sql0015 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0015-activity-monitoring.sql"), "utf8");
  await db.exec(sql0015, {
    onNotice: (msg) => {
      if (msg?.message) warnings.push(msg.message);
    },
  });
  assert.ok(
    warnings.some((w) => w.includes("Pravix Discord cron worker NOT scheduled")),
    "Cron scheduling failure/missing extensions must emit a visible warning rather than failing silently"
  );

  const adminId = "cde9bed1-9a36-4744-9c20-68126d92eddf";
  const userId = "11111111-1111-4111-8111-111111111111";

  await db.query(`insert into auth.users (id, email) values ($1, 'prince.kumar.dev.in@gmail.com'), ($2, 'listener@gmail.com')`, [adminId, userId]);
  await db.query(`insert into public.profiles (id, username) values ($1, 'prince6219'), ($2, 'listener1')`, [adminId, userId]);

  // Act as normal user
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await db.query(`select set_config('request.jwt.claim.email', 'listener@gmail.com', false)`);

  // 1. User records ACCOUNT_CREATED, LOGIN, SONG_PLAY (with idempotency check), LOGOUT
  await db.query(`select public.record_activity_event('ev_acc_1', 'ACCOUNT_CREATED', 'Windows', 'DESKTOP-A', 'dev1', 'King', 'DESKTOP-A')`);
  await db.query(`select public.record_activity_event('ev_login_1', 'LOGIN', 'Windows', 'DESKTOP-A', 'dev1', 'King', 'DESKTOP-A')`);
  await db.query(`select public.record_activity_event('ev_song_1', 'SONG_PLAY', 'Android', 'SM-S918B', 'dev2', null, 'SM-S918B', 'Naal Nachna', 'Afsana Khan', 210)`);
  // Duplicate event_id must be ignored idempotently
  await db.query(`select public.record_activity_event('ev_song_1', 'SONG_PLAY', 'Android', 'SM-S918B', 'dev2', null, 'SM-S918B', 'Naal Nachna', 'Afsana Khan', 210)`);
  await db.query(`select public.record_activity_event('ev_logout_1', 'LOGOUT', 'Website', 'Chrome', 'dev3')`);

  const songCount = await db.query(`select count(*)::int as c from public.pravix_activity_events where event_id = 'ev_song_1'`);
  assert.equal(songCount.rows[0].c, 1, "Idempotency prevents duplicate event_id");

  // 2. Unauthorized user cannot access admin_get_activity_monitoring or admin_delete_user
  await assert.rejects(
    () => db.query(`select public.admin_get_activity_monitoring()`),
    /Unauthorized/
  );
  await assert.rejects(
    () => db.query(`select public.admin_delete_user($1)`, [adminId]),
    /Unauthorized/
  );

  // 3. Switch to Admin: test disabled SONG_PLAY Discord setting still logs activity but marks queue 'skipped'
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [adminId]);
  await db.query(`select set_config('request.jwt.claim.email', 'prince.kumar.dev.in@gmail.com', false)`);
  await db.query(`update public.pravix_discord_settings set enabled_events = jsonb_set(enabled_events, '{SONG_PLAY}', 'false'::jsonb) where id = 1`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId]);
  await db.query(`select set_config('request.jwt.claim.email', 'listener@gmail.com', false)`);
  await db.query(`select public.record_activity_event('ev_song_skipped', 'SONG_PLAY', 'Windows', 'DESKTOP-B', 'dev4', 'UserB', 'DESKTOP-B', 'Test Song', 'Artist', 180)`);

  const skippedQ = await db.query(`select status from public.pravix_notification_queue where event_id = 'ev_song_skipped'`);
  assert.equal(skippedQ.rows[0].status, "skipped", "Disabled Discord event still records DB row with skipped queue status");

  // 4. Admin activates and deactivates VIP -> records VIP_ACTIVATED and VIP_DEACTIVATED on transitions only
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [adminId]);
  await db.query(`select set_config('request.jwt.claim.email', 'prince.kumar.dev.in@gmail.com', false)`);
  await db.query(`select public.admin_set_user_entitlement($1, 'lifetime', true, true, 'PAYMENT')`, [userId]);
  // Repeated active call must NOT emit another VIP_ACTIVATED
  await db.query(`select public.admin_set_user_entitlement($1, 'lifetime', true, true, 'PAYMENT')`, [userId]);
  await db.query(`select public.admin_set_user_entitlement($1, 'none', false, false, 'ADMIN')`, [userId]);

  const vipActCount = await db.query(`select count(*)::int as c from public.pravix_activity_events where event_type = 'VIP_ACTIVATED'`);
  const vipDeactCount = await db.query(`select count(*)::int as c from public.pravix_activity_events where event_type = 'VIP_DEACTIVATED'`);
  assert.equal(vipActCount.rows[0].c, 1);
  assert.equal(vipDeactCount.rows[0].c, 1);

  // 5. Admin deletes user -> ACCOUNT_DELETED recorded AND all prior activity history preserved!
  await db.query(`select public.admin_delete_user($1)`, [userId]);
  const deletedUserCheck = await db.query(`select count(*)::int as c from auth.users where id = $1`, [userId]);
  assert.equal(deletedUserCheck.rows[0].c, 0, "User deleted from auth.users");

  const monRes = await db.query(`select public.admin_get_activity_monitoring(1, 50, '', 'ALL', 'ALL', false, null, null, 'newest') as res`);
  const mon = monRes.rows[0].res;
  assert.equal(mon.stats.total_account_deleted, 1);
  assert.equal(mon.stats.total_logins, 1);
  assert.equal(mon.stats.total_logouts, 1);
  assert.equal(mon.stats.total_songs_played, 2);
  assert.equal(mon.stats.total_account_created, 1);
  assert.equal(mon.stats.total_vip_activated, 1);
  assert.equal(mon.stats.total_vip_deactivated, 1);
  assert.ok(mon.rows.length >= 8, "Historical activity preserved after account deletion");

  // 6. Stale 'processing' lock recovery
  await db.query(`
    update public.pravix_notification_queue
       set status = 'processing',
           locked_at = now() - interval '5 minutes'
     where event_id = 'ev_login_1'
  `);
  const reclaimedRes = await db.query(`select public.reclaim_stale_notification_jobs() as cnt`);
  assert.equal(reclaimedRes.rows[0].cnt, 1, "Stale processing job (>2m) reclaimed to pending");
  const reclaimedRow = await db.query(`select status, locked_at from public.pravix_notification_queue where event_id = 'ev_login_1'`);
  assert.equal(reclaimedRow.rows[0].status, "pending");
  assert.equal(reclaimedRow.rows[0].locked_at, null);
});

async function loadEdgeHandler() {
  const outFile = path.join(ROOT, ".test-build", "discord-activity.mjs");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, "supabase", "functions", "discord-activity", "index.ts")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    outfile: outFile,
    plugins: [
      {
        name: "stub-esm-sh",
        setup(build) {
          build.onResolve({ filter: /^https:\/\/esm\.sh\// }, (args) => ({
            path: args.path,
            namespace: "esm-sh-stub",
          }));
          build.onLoad({ filter: /.*/, namespace: "esm-sh-stub" }, () => ({
            contents: "export const createClient = () => { throw new Error('use mock createClientFn'); };",
            loader: "js",
          }));
        },
      },
    ],
  });
  const mod = await import(`file://${outFile.replace(/\\/g, "/")}?t=${Date.now()}`);
  return mod.handleRequest;
}

function createMockSupabaseEnv(initialJobs = []) {
  const jobs = initialJobs.map((j) => ({ ...j }));
  const settings = { id: 1, enabled: true, enabled_events: { LOGIN: true, SONG_PLAY: true, SYSTEM_ALERTS: true } };

  const applyFilters = (rows, filters) =>
    rows.filter((r) =>
      filters.every((f) => {
        if (f.op === "eq") return r[f.col] === f.val;
        if (f.op === "in") return f.vals.includes(r[f.col]);
        if (f.op === "lt") return r[f.col] && new Date(r[f.col]).getTime() < new Date(f.val).getTime();
        if (f.op === "lte") return !r[f.col] || new Date(r[f.col]).getTime() <= new Date(f.val).getTime();
        return true;
      })
    );

  const makeTableQuery = (table) => {
    const state = { filters: [], updatePatch: null, limitN: null, wantSelect: false, single: false };
    const exec = () => {
      if (table === "pravix_discord_settings") {
        if (state.updatePatch) Object.assign(settings, state.updatePatch);
        return { data: state.single ? settings : [settings], error: null };
      }
      if (table === "pravix_notification_queue") {
        const matched = applyFilters(jobs, state.filters);
        if (state.updatePatch) {
          for (const row of matched) Object.assign(row, state.updatePatch);
          return { data: state.wantSelect ? matched.map((r) => ({ ...r })) : null, error: null };
        }
        const slice = state.limitN ? matched.slice(0, state.limitN) : matched;
        return { data: slice.map((r) => ({ ...r })), error: null };
      }
      return { data: [], error: null };
    };
    const builder = {
      select() { state.wantSelect = true; return builder; },
      update(patch) { state.updatePatch = patch; return builder; },
      eq(col, val) { state.filters.push({ op: "eq", col, val }); return builder; },
      in(col, vals) { state.filters.push({ op: "in", col, vals }); return builder; },
      lt(col, val) { state.filters.push({ op: "lt", col, val }); return builder; },
      lte(col, val) { state.filters.push({ op: "lte", col, val }); return builder; },
      order() { return builder; },
      limit(n) { state.limitN = n; return builder; },
      maybeSingle() { state.single = true; return Promise.resolve(exec()); },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return builder;
  };

  const createClientFn = (_url, _key, opts) => {
    const authHeader = opts?.global?.headers?.Authorization || "";
    return {
      auth: {
        async getUser() {
          if (authHeader === "Bearer user-jwt") return { data: { user: { id: "u-1", email: "listener@gmail.com" } } };
          if (authHeader === "Bearer admin-jwt") return { data: { user: { id: "a-1", email: "prince.kumar.dev.in@gmail.com" } } };
          return { data: { user: null } };
        },
      },
      from: (table) => makeTableQuery(table),
    };
  };

  return { jobs, createClientFn };
}

test("Edge Function discord-activity: JWT & cron-secret auth, 15s timeout retry, atomic concurrency & no duplicate delivery", async () => {
  const handleRequest = await loadEdgeHandler();
  const baseEnv = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    SUPABASE_ANON_KEY: "anon-key",
    DISCORD_CRON_SECRET: "super-secret-cron-token",
    DISCORD_WEBHOOK_LOGIN: "https://discord.com/api/webhooks/test-login",
  };
  const envGet = (env) => (k) => env[k];

  // 1. Anonymous process_queue rejected (401)
  {
    const { createClientFn } = createMockSupabaseEnv();
    const res = await handleRequest(
      new Request("https://fn.local", { method: "POST", body: JSON.stringify({ action: "process_queue" }) }),
      { createClientFn, envGet: envGet(baseEnv) }
    );
    assert.equal(res.status, 401);
  }

  // 2. Invalid cron secret rejected (401)
  {
    const { createClientFn } = createMockSupabaseEnv();
    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "wrong-secret" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(baseEnv) }
    );
    assert.equal(res.status, 401);
  }

  // 3. Missing DISCORD_CRON_SECRET fails closed (401)
  {
    const { createClientFn } = createMockSupabaseEnv();
    const noCronEnv = { ...baseEnv, DISCORD_CRON_SECRET: "" };
    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-cron-token" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(noCronEnv) }
    );
    assert.equal(res.status, 401);
  }

  // 4. Ordinary authenticated user can dispatch process_queue (200) but is blocked (403) from admin actions
  {
    const { createClientFn } = createMockSupabaseEnv();
    const okRes = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { Authorization: "Bearer user-jwt" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(baseEnv) }
    );
    assert.equal(okRes.status, 200);

    for (const adminAction of ["status", "update_settings", "test_webhook", "retry_failed"]) {
      const denyRes = await handleRequest(
        new Request("https://fn.local", {
          method: "POST",
          headers: { Authorization: "Bearer user-jwt" },
          body: JSON.stringify({ action: adminAction }),
        }),
        { createClientFn, envGet: envGet(baseEnv) }
      );
      assert.equal(denyRes.status, 403, `Non-admin must be rejected for ${adminAction}`);
    }
  }

  // 5. Admin user can access admin actions (status -> 200) without leaking secrets
  {
    const { createClientFn } = createMockSupabaseEnv();
    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { Authorization: "Bearer admin-jwt" },
        body: JSON.stringify({ action: "status" }),
      }),
      { createClientFn, envGet: envGet(baseEnv) }
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.ok(!JSON.stringify(json).includes("https://discord.com/api/webhooks/"), "Webhook URLs must never appear in API responses");
  }

  // 6. Valid cron secret dispatches queue & Discord timeout triggers retry/backoff (with AbortSignal attached)
  {
    const { jobs, createClientFn } = createMockSupabaseEnv([
      {
        id: "job-timeout-1",
        event_id: "ev-t1",
        event_type: "LOGIN",
        status: "pending",
        attempts: 0,
        max_attempts: 5,
        locked_at: null,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        created_at: new Date().toISOString(),
        pravix_activity_events: { event_id: "ev-t1", event_type: "LOGIN", email: "a@b.com", platform: "Website" },
      },
    ]);
    let sawSignal = false;
    const timeoutFetch = async (_url, init) => {
      sawSignal = Boolean(init?.signal);
      throw new DOMException("The operation timed out.", "TimeoutError");
    };

    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-cron-token" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(baseEnv), fetchFn: timeoutFetch }
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(sawSignal, true, "Discord fetch must include AbortSignal.timeout(15000)");
    assert.equal(json.failed, 1);
    assert.equal(jobs[0].status, "failed");
    assert.equal(jobs[0].locked_at, null);
    assert.equal(jobs[0].attempts, 1);
    assert.ok(new Date(jobs[0].next_attempt_at).getTime() > Date.now(), "Backoff schedules retry in the future");
  }

  // 7. Concurrent workers do not claim the same job & no duplicate delivery
  {
    const { jobs, createClientFn } = createMockSupabaseEnv([
      {
        id: "job-conc-1",
        event_id: "ev-c1",
        event_type: "LOGIN",
        status: "pending",
        attempts: 0,
        max_attempts: 5,
        locked_at: null,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        created_at: new Date().toISOString(),
        pravix_activity_events: { event_id: "ev-c1", event_type: "LOGIN", email: "a@b.com", platform: "Desktop" },
      },
    ]);
    let discordCalls = 0;
    const slowOkFetch = async () => {
      discordCalls++;
      await new Promise((r) => setTimeout(r, 30));
      return new Response(null, { status: 204 });
    };

    const [r1, r2] = await Promise.all([
      handleRequest(
        new Request("https://fn.local", {
          method: "POST",
          headers: { "x-cron-secret": "super-secret-cron-token" },
          body: JSON.stringify({ action: "process_queue" }),
        }),
        { createClientFn, envGet: envGet(baseEnv), fetchFn: slowOkFetch }
      ),
      handleRequest(
        new Request("https://fn.local", {
          method: "POST",
          headers: { Authorization: "Bearer user-jwt" },
          body: JSON.stringify({ action: "process_queue" }),
        }),
        { createClientFn, envGet: envGet(baseEnv), fetchFn: slowOkFetch }
      ),
    ]);
    const j1 = await r1.json();
    const j2 = await r2.json();
    assert.equal(discordCalls, 1, "Only one concurrent worker may deliver a claimed job");
    assert.equal(j1.delivered + j2.delivered, 1);
    assert.equal(jobs[0].status, "delivered");

    // Subsequent run must never re-deliver a delivered job
    const r3 = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-cron-token" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(baseEnv), fetchFn: slowOkFetch }
    );
    const j3 = await r3.json();
    assert.equal(j3.processed, 0);
    assert.equal(discordCalls, 1);
  }

  // 8. Privacy redaction: Discord embeds omit email, user_id, device_id, windows_username, pc_hostname, device_name, admin_email
  {
    const { createClientFn } = createMockSupabaseEnv([
      {
        id: "job-priv-1",
        event_id: "ev-p1",
        event_type: "SONG_PLAY",
        status: "pending",
        attempts: 0,
        max_attempts: 5,
        locked_at: null,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        created_at: new Date().toISOString(),
        pravix_activity_events: {
          event_id: "ev-p1",
          event_type: "SONG_PLAY",
          user_id: "secret-uuid-999",
          email: "private.user@gmail.com",
          username: "safe_listener",
          platform: "Windows",
          windows_username: "KingPC",
          pc_hostname: "DESKTOP-SECRET",
          device_name: "MyLaptop",
          device_id: "dev-secret-123",
          song_title: "Midnight City",
          artist: "M83",
          duration_sec: 243,
          vip_details: { plan: "lifetime", admin_email: "admin.secret@gmail.com" },
          created_at: "2026-11-29T12:00:00Z",
        },
      },
    ]);
    let sentPayload = null;
    const captureFetch = async (_url, init) => {
      sentPayload = JSON.parse(String(init?.body || "{}"));
      return new Response(null, { status: 204 });
    };
    const privEnv = {
      ...baseEnv,
      DISCORD_WEBHOOK_SONG_PLAY: "https://discord.com/api/webhooks/test-song",
    };
    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-cron-token" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(privEnv), fetchFn: captureFetch }
    );
    assert.equal(res.status, 200);
    const serialized = JSON.stringify(sentPayload);
    for (const forbidden of [
      "private.user@gmail.com",
      "secret-uuid-999",
      "KingPC",
      "DESKTOP-SECRET",
      "MyLaptop",
      "dev-secret-123",
      "admin.secret@gmail.com",
    ]) {
      assert.ok(!serialized.includes(forbidden), `Discord embed must not contain ${forbidden}`);
    }
    for (const expected of ["safe_listener", "Windows", "Midnight City", "M83", "4:03", "IST"]) {
      assert.ok(serialized.includes(expected), `Discord embed must retain ${expected}`);
    }
  }

  // 9. Discord HTTP 429 Retry-After & HTTP 500 -> SYSTEM_ALERTS non-looping escalation
  {
    const { jobs, createClientFn } = createMockSupabaseEnv([
      {
        id: "job-429",
        event_id: "ev-429",
        event_type: "LOGIN",
        status: "pending",
        attempts: 0,
        max_attempts: 5,
        locked_at: null,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        created_at: new Date().toISOString(),
        pravix_activity_events: { event_id: "ev-429", event_type: "LOGIN", username: "u1", platform: "Windows" },
      },
      {
        id: "job-perm-fail",
        event_id: "ev-pf",
        event_type: "LOGIN",
        status: "failed",
        attempts: 4,
        max_attempts: 5,
        locked_at: null,
        next_attempt_at: new Date(Date.now() - 1000).toISOString(),
        created_at: new Date().toISOString(),
        pravix_activity_events: { event_id: "ev-pf", event_type: "LOGIN", username: "u2", platform: "Windows" },
      },
    ]);
    const calledUrls = [];
    const errFetch = async (url) => {
      calledUrls.push(url);
      if (url.includes("test-alerts")) return new Response(null, { status: 204 });
      if (calledUrls.length === 1) {
        return new Response(JSON.stringify({ retry_after: 2 }), { status: 429, headers: { "Content-Type": "application/json" } });
      }
      return new Response("upstream error", { status: 500 });
    };
    const errEnv = {
      ...baseEnv,
      DISCORD_WEBHOOK_SYSTEM_ALERTS: "https://discord.com/api/webhooks/test-alerts",
    };
    const res = await handleRequest(
      new Request("https://fn.local", {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-cron-token" },
        body: JSON.stringify({ action: "process_queue" }),
      }),
      { createClientFn, envGet: envGet(errEnv), fetchFn: errFetch }
    );
    assert.equal(res.status, 200);
    assert.equal(jobs[0].status, "failed");
    assert.equal(jobs[0].last_error, "Discord rate limit (429)");
    assert.equal(jobs[1].status, "failed");
    assert.equal(jobs[1].attempts, 5);
    assert.ok(calledUrls.some((u) => u.includes("test-alerts")), "Permanent failure must emit SYSTEM_ALERTS");
  }
});

test("SONG_PLAY lifecycle: fires only on track start (playing & Automix), never on pause/resume/seek/load", () => {
  const audioSrc = fs.readFileSync(path.join(ROOT, "src", "lib", "audio.ts"), "utf8");
  const startMatches = audioSrc.match(/notifySongPlayStarted\(/g) || [];
  assert.equal(startMatches.length, 3, "notifySongPlayStarted defined once and called at exact 2 start sites (completeTransition + playing start)");
  assert.ok(audioSrc.includes('emitPlayEvent("start", f.to, pos, 0, 0);\n    notifySongPlayStarted(f.to);') || audioSrc.includes('emitPlayEvent("start", f.to, pos, 0, 0);\r\n    notifySongPlayStarted(f.to);'));
  assert.ok(audioSrc.includes('emitPlayEvent("start", cur, el().currentTime, 0, 0);\n        notifySongPlayStarted(cur);') || audioSrc.includes('emitPlayEvent("start", cur, el().currentTime, 0, 0);\r\n        notifySongPlayStarted(cur);'));
});

test("Discord Rich Presence: builds Spotify-style Listening payload with song, artist, timestamps, and Download Pravix button", async () => {
  const outFile = path.join(ROOT, ".test-build", "discord-rpc.mjs");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(ROOT, "electron", "discord-rpc.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: outFile,
    external: ["electron", "electron-updater"],
  });
  const mod = await import(`file://${outFile.replace(/\\/g, "/")}?t=${Date.now()}`);
  const playing = mod.buildDiscordActivityPayload(
    {
      id: "trk_1",
      title: "Naal Nachna",
      artist: "Afsana Khan",
      album: "Pravix Hits",
      art: "https://img.example.com/cover.jpg",
      durationSec: 210,
      positionSec: 30,
      playing: true,
    },
    "https://pravix.example.com",
    1_700_000_000_000
  );
  assert.equal(playing.type, 2);
  assert.equal(playing.details, "Naal Nachna");
  assert.equal(playing.state, "by Afsana Khan");
  assert.equal(playing.assets.large_image, "https://img.example.com/cover.jpg");
  assert.equal(playing.assets.large_text, "Pravix Hits");
  assert.equal(playing.timestamps.start, 1_700_000_000_000 - 30_000);
  assert.equal(playing.timestamps.end, 1_700_000_000_000 + 180_000);
  assert.deepEqual(playing.buttons, [{ label: "Download Pravix", url: "https://pravix.example.com" }]);

  const paused = mod.buildDiscordActivityPayload(
    { id: "trk_1", title: "Naal Nachna", artist: "Afsana Khan", playing: false },
    "https://pravix.example.com"
  );
  assert.equal(paused.state, "Paused • Afsana Khan");
  assert.equal(paused.timestamps, undefined);
  assert.equal(mod.buildDiscordActivityPayload(null), null);
});

test("Migration 0016: ACL hardening, clear failure on missing prerequisites, and idempotent cron scheduling", async () => {
  const db = new PGlite();

  await db.exec(`
    do $$ begin
      create role anon;
      create role authenticated;
      create role service_role;
    exception when duplicate_object then null;
    end $$;

    create schema if not exists auth;
    create schema if not exists realtime;
    create table realtime.messages (extension text);
    create or replace function realtime.topic() returns text language sql as $$ select 'room:1'; $$;
    create or replace function realtime.send(jsonb, text, text, boolean) returns void language sql as $$ select; $$;

    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
    create table auth.sessions (id uuid default gen_random_uuid(), user_id uuid);
    create table auth.refresh_tokens (id serial, user_id text);
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object('email', coalesce(current_setting('request.jwt.claim.email', true), ''), 'sub', coalesce(current_setting('request.jwt.claim.sub', true), ''));
    $$;

    create table public.profiles (id uuid primary key, username text unique);
    create table public.user_data (user_id uuid, store_name text, payload jsonb, updated_at timestamptz);
    create table public.pending_payments (id text primary key, user_id uuid, user_email text, username text, plan text, amount_inr integer, payment_status text, utr text, created_at timestamptz default now(), updated_at timestamptz default now());
    create table public.device_logs (id serial primary key, user_id uuid, email text, username text, pc_username text, hostname text, platform text, device_id text, event_type text, created_at timestamptz default now());
    create table public.user_entitlements (user_id uuid primary key, plan text, is_lifetime boolean, active boolean, granted_at timestamptz, initial_amount_inr integer, updated_at timestamptz);
    create table public.listening_leaderboard (user_id uuid primary key, username text, display_name text, avatar_color text, avatar_letter text, tracks_played integer default 0, seconds_listened integer default 0, points bigint default 0, is_premium boolean default false, last_listened_at timestamptz, updated_at timestamptz);
    create or replace function public.is_pravix_admin_strict() returns boolean language sql stable security definer as $$
      select lower(coalesce(current_setting('request.jwt.claim.email', true), '')) in ('prince.kumar.dev.in@gmail.com', 'prince12kumarixc@gmail.com');
    $$;
    create or replace function public.admin_list_users_full() returns table (user_id uuid) language sql security definer as $$ select id from auth.users; $$;
    create or replace function public.admin_set_user_xp(p_target_user_id uuid, p_points bigint) returns jsonb language sql security definer as $$ select '{}'::jsonb; $$;
  `);

  const sql0002 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0002-rooms.sql"), "utf8");
  const sql0003 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0003-display-names.sql"), "utf8");
  const sql0004 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0004-room-queue-and-away.sql"), "utf8");
  const sql0015 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0015-activity-monitoring.sql"), "utf8");
  const sql0016 = fs.readFileSync(path.join(MIGRATIONS_DIR, "20261129193700_cron_and_acl_hardening.sql"), "utf8");

  await db.exec(sql0002);
  await db.exec(sql0003);
  await db.exec(sql0004);
  await db.exec(sql0015);

  // Simulate drifted production grants before 0016
  await db.exec(`
    grant all on public.display_names to anon, authenticated;
    grant execute on function public._enqueue_pravix_activity(text, text, uuid, text, text, text, text, text, text, text, text, text, integer, jsonb, jsonb) to anon, authenticated;
    grant execute on function public.reclaim_stale_notification_jobs() to anon, authenticated;
    grant execute on function public.room_drop(uuid, uuid, text) to anon, authenticated;
    grant execute on function public.is_pravix_admin_strict() to anon;
  `);

  // 1. Fails clearly when pg_cron/pg_net/supabase_vault are missing
  await assert.rejects(() => db.exec(sql0016), /requires pg_cron, pg_net, and supabase_vault/);

  // 2. Stub extensions & Vault without DISCORD_CRON_SECRET -> fails clearly on missing secret
  await db.exec(`
    create schema if not exists cron;
    create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
    create or replace function cron.schedule(p_name text, p_sched text, p_cmd text) returns bigint language plpgsql as $$
    begin
      insert into cron.job (jobname, schedule, command) values (p_name, p_sched, p_cmd)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
      return 1;
    end $$;
    create or replace function cron.unschedule(p_name text) returns boolean language plpgsql as $$
    begin
      delete from cron.job where jobname = p_name;
      return true;
    end $$;

    create schema if not exists vault;
    create table vault.decrypted_secrets (name text primary key, decrypted_secret text);

    -- Shadow pg_extension in pg_temp or test via cron/vault presence; in PGlite we can insert into pg_extension? No, catalog is read-only.
  `);

  // Verify ACLs directly by running sections 1-5 of 0016 (before the pg_extension check) AND testing cron SQL with mocked extension check
  const aclOnlySql = sql0016.split("-- 6. Idempotent Vault-authenticated")[0];
  await db.exec(aclOnlySql);
  // Idempotent re-run of ACLs
  await db.exec(aclOnlySql);

  // Check anonymous activity injection & queue recovery rejected
  const privRes = await db.query(`
    select
      has_function_privilege('anon', 'public._enqueue_pravix_activity(text,text,uuid,text,text,text,text,text,text,text,text,text,integer,jsonb,jsonb)', 'EXECUTE') as anon_enq,
      has_function_privilege('authenticated', 'public._enqueue_pravix_activity(text,text,uuid,text,text,text,text,text,text,text,text,text,integer,jsonb,jsonb)', 'EXECUTE') as auth_enq,
      has_function_privilege('anon', 'public.reclaim_stale_notification_jobs()', 'EXECUTE') as anon_reclaim,
      has_function_privilege('authenticated', 'public.reclaim_stale_notification_jobs()', 'EXECUTE') as auth_reclaim,
      has_function_privilege('service_role', 'public.reclaim_stale_notification_jobs()', 'EXECUTE') as srv_reclaim,
      has_function_privilege('anon', 'public.room_drop(uuid,uuid,text)', 'EXECUTE') as anon_room_drop,
      has_function_privilege('authenticated', 'public.room_drop(uuid,uuid,text)', 'EXECUTE') as auth_room_drop,
      has_function_privilege('anon', 'public.room_create()', 'EXECUTE') as anon_room_create,
      has_function_privilege('authenticated', 'public.room_create()', 'EXECUTE') as auth_room_create,
      has_function_privilege('anon', 'public.is_pravix_admin_strict()', 'EXECUTE') as anon_is_admin,
      has_function_privilege('authenticated', 'public.is_pravix_admin_strict()', 'EXECUTE') as auth_is_admin,
      has_function_privilege('anon', 'public.admin_list_users_full()', 'EXECUTE') as anon_admin_list,
      has_function_privilege('authenticated', 'public.admin_list_users_full()', 'EXECUTE') as auth_admin_list,
      has_table_privilege('anon', 'public.display_names', 'SELECT') as anon_dn_sel,
      has_table_privilege('authenticated', 'public.display_names', 'SELECT') as auth_dn_sel,
      has_table_privilege('authenticated', 'public.display_names', 'INSERT') as auth_dn_ins,
      has_table_privilege('authenticated', 'public.display_names', 'UPDATE') as auth_dn_upd,
      has_table_privilege('authenticated', 'public.display_names', 'DELETE') as auth_dn_del
  `);
  const p = privRes.rows[0];
  assert.equal(p.anon_enq, false);
  assert.equal(p.auth_enq, false);
  assert.equal(p.anon_reclaim, false);
  assert.equal(p.auth_reclaim, false);
  assert.equal(p.srv_reclaim, true);
  assert.equal(p.anon_room_drop, false);
  assert.equal(p.auth_room_drop, false);
  assert.equal(p.anon_room_create, false);
  assert.equal(p.auth_room_create, true);
  assert.equal(p.anon_is_admin, false);
  assert.equal(p.auth_is_admin, true);
  assert.equal(p.anon_admin_list, false);
  assert.equal(p.auth_admin_list, true);
  assert.equal(p.anon_dn_sel, false);
  assert.equal(p.auth_dn_sel, true);
  assert.equal(p.auth_dn_ins, true);
  assert.equal(p.auth_dn_upd, true);
  assert.equal(p.auth_dn_del, false);

  // Verify cron.schedule idempotency & Vault lookup
  await db.exec(`insert into vault.decrypted_secrets (name, decrypted_secret) values ('DISCORD_CRON_SECRET', 'test-only-vault-token');`);
  const cronBlock = ("do $$" + sql0016.split("do $$")[1])
    .replace("select exists (select 1 from pg_extension where extname = 'pg_cron') into v_has_cron;", "v_has_cron := true;")
    .replace("select exists (select 1 from pg_extension where extname = 'pg_net') into v_has_net;", "v_has_net := true;")
    .replace("select exists (select 1 from pg_extension where extname = 'supabase_vault') into v_has_vault;", "v_has_vault := true;");

  await db.exec(cronBlock);
  await db.exec(cronBlock);
  const cronJobs = await db.query(`select jobname, schedule, command from cron.job where jobname = 'pravix-discord-queue-worker'`);
  assert.equal(cronJobs.rows.length, 1);
  assert.equal(cronJobs.rows[0].schedule, "* * * * *");
  assert.ok(cronJobs.rows[0].command.includes("vault.decrypted_secrets"));
  assert.ok(!cronJobs.rows[0].command.includes("test-only-vault-token"), "Cron SQL must read from Vault dynamically, never hardcode secret");

  // 3. Missing DISCORD_CRON_SECRET in Vault when extensions ARE present -> fails clearly with no partial cron job
  await db.exec(`delete from cron.job; delete from vault.decrypted_secrets;`);
  await assert.rejects(
    () => db.exec(cronBlock),
    /Required Vault secret DISCORD_CRON_SECRET is missing/
  );
  const partialCron = await db.query(`select count(*)::int as c from cron.job where jobname = 'pravix-discord-queue-worker'`);
  assert.equal(partialCron.rows[0].c, 0, "No partially scheduled cron job may remain after failure");

  // 4. Runtime privilege execution tests (SET LOCAL ROLE anon / authenticated)
  const rtUserId = "22222222-2222-4222-8222-222222222222";
  await db.query(`insert into auth.users (id, email) values ($1, 'rt@gmail.com')`, [rtUserId]);
  await db.query(`insert into public.profiles (id, username) values ($1, 'rt_user')`, [rtUserId]);
  await db.exec(`grant usage on schema public to anon, authenticated;`);

  // 4a. Authenticated user can execute record_activity_event (nested _enqueue_pravix_activity) & room_create (nested room_* helpers)
  await db.exec(`begin;`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [rtUserId]);
  await db.query(`select set_config('request.jwt.claim.email', 'rt@gmail.com', true)`);
  await db.exec(`set local role authenticated;`);
  const actRt = await db.query(`select public.record_activity_event('ev_rt_1', 'LOGIN', 'Windows', 'PC-RT', 'dev-rt') as res`);
  assert.equal(actRt.rows[0].res.success, true);
  const roomRt = await db.query(`select public.room_create() as res`);
  assert.ok(roomRt.rows[0].res.code, "room_create must succeed via nested SECURITY DEFINER room_* helpers");
  await db.exec(`commit;`);

  // 4b. Anonymous role is rejected at runtime on internal helpers, room RPCs, admin RPCs, and display_names
  for (const stmt of [
    `select public._enqueue_pravix_activity('ev_anon', 'VIP_ACTIVATED', '${rtUserId}', 'x@y.com', 'x', 'System')`,
    `select public.reclaim_stale_notification_jobs()`,
    `select public.room_drop(gen_random_uuid(), '${rtUserId}', 'kick')`,
    `select public.room_create()`,
    `select public.admin_list_users_full()`,
    `select * from public.display_names`,
  ]) {
    await db.exec(`begin; set local role anon;`);
    await assert.rejects(() => db.query(stmt), /permission denied/);
    await db.exec(`rollback;`);
  }

  // 4c. Removing required authenticated permission deliberately causes runtime failure
  await db.exec(`begin;`);
  await db.exec(`revoke execute on function public.record_activity_event(text, text, text, text, text, text, text, text, text, integer, jsonb) from authenticated;`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [rtUserId]);
  await db.exec(`set local role authenticated;`);
  await assert.rejects(
    () => db.query(`select public.record_activity_event('ev_rt_fail', 'LOGIN', 'Windows')`),
    /permission denied/
  );
  await db.exec(`rollback;`);
});
