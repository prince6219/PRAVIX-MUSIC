# Migration 0016 Pre-Migration Production Safety Audit (READ-ONLY)

- **Audit Timestamp:** `2026-11-29T19:43:10+05:30`
- **Project:** `Pravix`
- **Project Ref:** `ioerubicihgnipqqiycn` (`ap-south-1` / Mumbai)
- **Migration Under Review:** `supabase/migrations/20261129193700_cron_and_acl_hardening.sql`
- **Verdict:** **PASS** (Ready for `npx supabase db push --remote --skip-vault` once explicitly authorized; zero unexpected privilege loss or compatibility issues)

---

## 1. Production ACL Snapshot

### 1.1 `public.display_names` Table
- **Owner:** `postgres`
- **RLS Enabled:** `true` (`relforcerowsecurity = false`)
- **Current Table Grants (`information_schema.role_table_grants`):**
  - `PUBLIC`: None
  - `anon`: `SELECT, INSERT, UPDATE, DELETE` *(unintended drift from `0003`)*
  - `authenticated`: `SELECT, INSERT, UPDATE, DELETE` *(`DELETE` is unintended drift from `0003`)*
  - `service_role`: `REFERENCES, TRIGGER, TRUNCATE` (plus `BYPASSRLS` role attribute)
  - `postgres`: `ALL` (grantable)
- **Existing RLS Policies (`pg_policies`):**
  1. `"read own display name"` (`SELECT`, `authenticated`): `(( SELECT auth.uid() AS uid) = user_id)`
  2. `"add own display name"` (`INSERT`, `authenticated`): `(( SELECT auth.uid() AS uid) = user_id)`
  3. `"change own display name"` (`UPDATE`, `authenticated`): `(( SELECT auth.uid() AS uid) = user_id)` / `(( SELECT auth.uid() AS uid) = user_id)`

### 1.2 Internal Functions (11)

| Function | Signature | Owner | `SECURITY DEFINER` / `search_path` | `PUBLIC` | `anon` | `authenticated` | `service_role` |
|---|---|---|---|---|---|---|---|
| `_enqueue_pravix_activity` | `(text, text, uuid, text, text, text, text, text, text, text, text, text, integer, jsonb, jsonb)` | `postgres` | `true` / `public, auth` | `false` | `true` | `true` | `false` |
| `reclaim_stale_notification_jobs` | `()` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_now_ms` | `()` | `postgres` | `false` / `public` | `false` | `true` | `true` | `false` |
| `room_member_name` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_state` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_note` | `(uuid, text)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_broadcast` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_drop` | `(uuid, uuid, text)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_drop_away` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_song_ok` | `(jsonb)` | `postgres` | `false` / `public` | `false` | `true` | `true` | `false` |
| `display_name_to_rooms` | `()` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |

### 1.3 Client-Facing Room RPCs (10)

| Function | Signature | Owner | `SECURITY DEFINER` / `search_path` | `PUBLIC` | `anon` | `authenticated` | `service_role` |
|---|---|---|---|---|---|---|---|
| `room_clock` | `()` | `postgres` | `false` / `public` | `false` | `true` | `true` | `false` |
| `room_create` | `()` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_join` | `(text)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_leave` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_ping` | `(uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_update` | `(uuid, bigint, jsonb, bigint, boolean, jsonb, boolean, text)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_set_host_only` | `(uuid, boolean)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_make_host` | `(uuid, uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_remove` | `(uuid, uuid)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |
| `room_topic_ok` | `(text)` | `postgres` | `true` / `public` | `false` | `true` | `true` | `false` |

### 1.4 Admin Functions (6)

| Function | Signature | Owner | `SECURITY DEFINER` / `search_path` | `PUBLIC` | `anon` | `authenticated` | `service_role` |
|---|---|---|---|---|---|---|---|
| `is_pravix_admin_strict` | `()` | `postgres` | `true` / `public, auth` | `true` | `true` | `true` | `true` |
| `admin_list_users_full` | `()` | `postgres` | `true` / `public, auth` | `false` | `true` | `true` | `false` |
| `admin_delete_user` | `(uuid)` | `postgres` | `true` / `public, auth` | `false` | `true` | `true` | `false` |
| `admin_get_activity_monitoring` | `(integer, integer, text, text, text, boolean, timestamptz, timestamptz, text)` | `postgres` | `true` / `public, auth` | `false` | `true` | `true` | `false` |
| `admin_set_user_entitlement` | `(uuid, text, boolean, boolean, text)` | `postgres` | `true` / `public, auth` | `false` | `true` | `true` | `false` |
| `admin_set_user_xp` | `(uuid, bigint)` | `postgres` | `true` / `public, auth` | `true` | `true` | `true` | `true` |

---

## 2. Backup & PITR Verification

- **Supabase CLI (`npx supabase backups list --remote=ioerubicihgnipqqiycn`):**
  - `walg_enabled`: `true`
  - `pitr_enabled`: `false`
  - `backups`: `[]`
  - `physical_backup_data`: `{}`
- **Supabase Dashboard Database Backups page (visual check):** `UNKNOWN` (cannot be visually inspected without an authenticated Dashboard browser session). Retention period, whether a Dashboard-triggered manual/daily backup exists outside the CLI response, and manual backup availability on the current plan are `UNKNOWN` until checked in the Dashboard UI.

---

## 3. Comparison Against `20261129193700_cron_and_acl_hardening.sql`

- **Permissions that will be REVOKED:**
  - `public.display_names`: `SELECT, INSERT, UPDATE, DELETE` from `anon`; `DELETE` from `authenticated`.
  - All 11 internal functions: `EXECUTE` from `public, anon, authenticated`.
  - All 10 client-facing Room RPCs: `EXECUTE` from `public, anon`.
  - All 6 Admin functions (`is_pravix_admin_strict`, `admin_list_users_full`, `admin_delete_user`, `admin_get_activity_monitoring`, `admin_set_user_entitlement`, `admin_set_user_xp`): `EXECUTE` from `public, anon`.
- **Permissions that will be GRANTED:**
  - `public.display_names`: `SELECT, INSERT, UPDATE` to `authenticated` (already held, preserved explicitly).
  - `public.reclaim_stale_notification_jobs()`: `EXECUTE` to `service_role`.
  - `public.is_pravix_admin_strict()`: `EXECUTE` to `authenticated, service_role`.
  - All 10 client-facing Room RPCs & 5 Admin RPCs: `EXECUTE` to `authenticated` (preserved).
- **Unexpected privilege loss / Compatibility risk:** **None.** Every application callsite across Desktop, Android, Website, and `discord-activity` Edge Function uses `authenticated` or `service_role`, and nested `SECURITY DEFINER` calls run as `postgres`.
- **Difference between current prod state and expected post-0016 state:** Current prod has `anon=true` across all 27 functions and `display_names`, plus `authenticated=true` on internal helpers (`_enqueue_pravix_activity`, `room_drop`, etc.). Migration `0016` resolves every one of these discrepancies and installs `pravix-discord-queue-worker`.

---

## 4. Risks & Recommendations

1. **PITR disabled (`pitr_enabled: false`) & Dashboard backup status `UNKNOWN`:** Confirm in Supabase Dashboard -> Database -> Backups whether a daily snapshot is present before executing `db push`, although `0016` performs zero table/data DDL and runs atomically in one transaction.
2. **Recommendation:** **PASS** — proceed with `npx supabase db push --remote --skip-vault` once explicitly authorized by the user.
