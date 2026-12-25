# Pravix Desktop — Account Deletion Architecture & GDPR Compliance

This document outlines the design, security boundaries, and roadmap for user self-service account deletion and administrative privacy compliance in **Pravix Desktop**.

---

## 1. Overview & Privacy Standards

In accordance with global privacy principles (GDPR / CCPA) and user trust policies:
- Users have the right to permanently erase their account, profile data, playlist history, and cloud sync backups.
- Local desktop reset erases machine storage (`localStorage`, cached tokens, device history).
- Cloud erasure requires authorized server-side execution via Supabase Admin API.

---

## 2. Security Boundaries & Execution Path

The desktop client application **must never** hold or embed the Supabase `service_role` secret key. Therefore, account deletion follows a secure multi-tier path:

1. **Re-Authentication Gate:**
   The user navigates to **Settings → Account → Delete Account** and enters their password or re-authorizes via Google OAuth to confirm intent.
2. **Edge Function Invocation:**
   The client invokes a secured Supabase Edge Function (`/functions/v1/delete-account`) passing the authenticated Bearer JWT.
3. **Admin Deletion & Cascade:**
   The Edge Function verifies the JWT, retrieves the caller's `user_id`, and calls `supabase.auth.admin.deleteUser(userId)`.
   Because foreign keys are configured with `on delete cascade`, records in `profiles`, `user_data`, and associated tables are immediately wiped.
4. **Local State Purge:**
   Upon receiving HTTP 200, the client clears all local databases, resets Zustand player stores, revokes device sessions, and transitions to the onboarding guest view.

---

## 3. Administrative Deletion

Until the self-service Edge Function is deployed, administrators can purge accounts manually via the Supabase Dashboard:
1. Navigate to **Authentication → Users**.
2. Search user by email or username.
3. Click **Delete User**; database triggers automatically prune dependent rows.
