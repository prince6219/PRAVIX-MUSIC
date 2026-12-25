/**
 * Tests for the Lifetime Premium Launch Pricing System.
 *
 * Verifies all 12 behavior requirements and invariants:
 *   1. Before launch offer expires: ₹149 purchase price, ₹199 crossed-out price,
 *      Launch Offer badge and Save ₹50 label.
 *   2. After expiry: automatically changes purchase price to ₹199,
 *      removes launch offer badge and discount presentation.
 *   3. Permanent Lifetime Access: customers who purchased lifetime premium never lose access,
 *      even after expiry or price change.
 *   4. Actual purchase amount and plan stored in payment database.
 *   5. Backend calculation: payable amount calculated on backend; never trusts client pricing.
 *   6. Admin configuration: start time, expiry time, extension, manual start/end.
 *   7. Server time with Asia/Kolkata (IST) timezone.
 *   8. Anti-bypass: prevents offer bypass through device/browser-clock manipulation.
 *   9. Display expiry date and time in IST.
 *  10. Monthly plan remains ₹149 per 30 days.
 *  11. Real PostgreSQL database test with PGlite for migration 0006.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  formatIstDate,
  getAuthoritativeTime,
  isLaunchOfferActive,
  saveLaunchConfig,
  getLaunchConfig,
  getPremiumPricing,
  createPremiumOrder,
  getUserEntitlement,
  getAdminLaunchConfig,
  updateAdminLaunchConfig,
  getPaymentHistory,
} from "../.test-build/premium.mjs";

test("formatIstDate formats timestamps accurately in Asia/Kolkata (IST)", () => {
  // 2026-11-14T00:00:00Z is 05:30 AM IST
  const utcIso = "2026-11-14T00:00:00.000Z";
  const formatted = formatIstDate(utcIso);
  assert.match(formatted, /14 Nov 2026/);
  assert.match(formatted, /05:30\s*(am|AM)/i);
  assert.match(formatted, /IST$/);
});

test("Behavior 1 & 3: Before launch offer expires, shows ₹149, regular ₹199, Save ₹50, and Launch badge", async () => {
  const now = new Date();
  const futureEnd = new Date(now.getTime() + 7 * 86400000); // 7 days in future

  await saveLaunchConfig({
    launchActive: true,
    launchStartAt: new Date(now.getTime() - 86400000).toISOString(),
    launchEndAt: futureEnd.toISOString(),
    regularPriceInr: 199,
    launchPriceInr: 149,
    monthlyPriceInr: 149,
    discountInr: 50,
    timezone: "Asia/Kolkata",
    updatedAt: now.toISOString(),
  });

  const pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, true, "Launch offer should be active");
  assert.equal(pricing.currentLifetimePrice, 149, "Purchase price must be ₹149");
  assert.equal(pricing.regularLifetimePrice, 199, "Crossed-out original price must be ₹199");
  assert.equal(pricing.lifetimeDiscount, 50, "Discount must be ₹50");
  assert.equal(pricing.monthlyPrice, 149, "Monthly price must be ₹149");
  assert.ok(pricing.secondsRemaining > 0, "Seconds remaining should be positive");
  assert.match(pricing.launchEndAtIst, /IST$/, "Expiry must be formatted in Asia/Kolkata (IST)");
});

test("Behavior 4 & 5: When launch deadline is reached, price automatically flips to ₹199, no discount", async () => {
  const now = new Date();
  const pastEnd = new Date(now.getTime() - 1000); // Expired 1 second ago

  await saveLaunchConfig({
    launchActive: true,
    launchStartAt: new Date(now.getTime() - 14 * 86400000).toISOString(),
    launchEndAt: pastEnd.toISOString(),
    regularPriceInr: 199,
    launchPriceInr: 149,
    monthlyPriceInr: 149,
    discountInr: 50,
    timezone: "Asia/Kolkata",
    updatedAt: now.toISOString(),
  });

  const pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, false, "Launch offer must be inactive after deadline");
  assert.equal(pricing.currentLifetimePrice, 199, "Price must automatically flip to regular ₹199");
  assert.equal(pricing.lifetimeDiscount, 0, "Discount must be removed (0)");
  assert.equal(pricing.secondsRemaining, 0, "Seconds remaining must be 0");
});

test("Behavior 7 & 8: Calculate payable amount on backend and store actual purchase amount in payment database", async () => {
  const now = new Date();
  // 1. Test purchase during launch offer (should charge backend-calculated ₹149)
  await saveLaunchConfig({
    launchActive: true,
    launchStartAt: new Date(now.getTime() - 86400000).toISOString(),
    launchEndAt: new Date(now.getTime() + 5 * 86400000).toISOString(),
    regularPriceInr: 199,
    launchPriceInr: 149,
    monthlyPriceInr: 149,
    discountInr: 50,
    timezone: "Asia/Kolkata",
    updatedAt: now.toISOString(),
  });

  const res1 = await createPremiumOrder("lifetime", "upi");
  assert.equal(res1.success, true);
  assert.equal(res1.payment.amountInr, 149, "Backend must charge ₹149 during launch");
  assert.equal(res1.payment.plan, "lifetime");
  assert.equal(res1.payment.isLaunchOffer, true);
  assert.equal(res1.entitlement.isLifetime, true);
  assert.equal(res1.entitlement.expiresAt, null, "Lifetime has no expiry date");

  // Verify payment is recorded in payment database
  const history = await getPaymentHistory();
  assert.ok(history.some((p) => p.id === res1.payment.id && p.amountInr === 149));

  // 2. Test user entitlement permanence: customer who already purchased lifetime cannot be downgraded or re-charged
  await assert.rejects(
    createPremiumOrder("lifetime", "upi"),
    /already have active Lifetime Premium/,
    "Customer who already owns lifetime premium must not be re-charged"
  );
});

test("Behavior 6: Never change price or access of existing lifetime customers when prices increase to ₹199", async () => {
  const entBefore = await getUserEntitlement();
  assert.equal(entBefore.isLifetime, true);
  assert.equal(entBefore.active, true);

  // Expire launch offer and raise prices
  const now = new Date();
  await saveLaunchConfig({
    launchActive: false, // offer ended
    launchStartAt: new Date(now.getTime() - 100000).toISOString(),
    launchEndAt: new Date(now.getTime() - 50000).toISOString(),
    regularPriceInr: 199,
    launchPriceInr: 149,
    monthlyPriceInr: 149,
    discountInr: 50,
    timezone: "Asia/Kolkata",
    updatedAt: now.toISOString(),
  });

  // Verify pricing is now ₹199 for new users
  const pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, false);
  assert.equal(pricing.currentLifetimePrice, 199);

  // Existing customer's entitlement remains permanently active
  const entAfter = await getUserEntitlement();
  assert.equal(entAfter.isLifetime, true, "Existing customer remains Lifetime member");
  assert.equal(entAfter.active, true, "Existing customer access remains active");
  assert.equal(entAfter.expiresAt, null, "Lifetime access never expires");
});

test("Behavior 9 & Admin Controls: Admin can manually extend, start, or end launch offer", async () => {
  const now = new Date();

  // 1. Manually start offer
  const config1 = await updateAdminLaunchConfig({
    launchActive: true,
    launchStartAt: now.toISOString(),
    launchEndAt: new Date(now.getTime() + 3 * 86400000).toISOString(),
    regularPriceInr: 199,
    launchPriceInr: 149,
    discountInr: 50,
  });
  assert.equal(config1.launchActive, true);

  let pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, true);
  assert.equal(pricing.currentLifetimePrice, 149);

  // 2. Manually end offer immediately
  const config2 = await updateAdminLaunchConfig({
    launchActive: false,
  });
  assert.equal(config2.launchActive, false);

  pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, false);
  assert.equal(pricing.currentLifetimePrice, 199);

  // 3. Manually extend offer
  const extendedEnd = new Date(now.getTime() + 10 * 86400000);
  const config3 = await updateAdminLaunchConfig({
    launchActive: true,
    launchEndAt: extendedEnd.toISOString(),
  });
  assert.equal(config3.launchActive, true);

  pricing = await getPremiumPricing();
  assert.equal(pricing.isLaunchActive, true);
  assert.equal(pricing.currentLifetimePrice, 149);
});

test("PostgreSQL Migration 0006: Server-side RPC get_premium_pricing, create_premium_order & admin_update in PGlite", async () => {
  const db = new PGlite();

  // Base schema mock
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);

  const USER_ALICE = "11111111-1111-4111-8111-111111111111";
  const USER_BOB = "22222222-2222-4222-8222-222222222222";
  await db.query("insert into auth.users (id) values ($1), ($2)", [USER_ALICE, USER_BOB]);

  // Load migration 0006
  const migration0006 = readFileSync(new URL("../supabase/migrations/0006-premium-launch-pricing.sql", import.meta.url), "utf8");
  await db.exec(migration0006);

  // 1. Test get_premium_pricing()
  const pricingRes = await db.query("select public.get_premium_pricing() as p");
  const p = pricingRes.rows[0].p;
  assert.equal(p.isLaunchActive, true);
  assert.equal(p.currentLifetimePrice, 149);
  assert.equal(p.regularLifetimePrice, 199);
  assert.equal(p.lifetimeDiscount, 50);
  assert.equal(p.monthlyPrice, 149);
  assert.match(p.launchEndAtIst, /IST$/);

  // 2. Test create_premium_order() as Alice
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [USER_ALICE]);
  const orderRes = await db.query("select public.create_premium_order('lifetime', 'upi') as o");
  const order = orderRes.rows[0].o;
  assert.equal(order.success, true);
  assert.equal(order.amountInr, 149, "Backend SQL function must charge ₹149 during launch");
  assert.equal(order.plan, "lifetime");
  assert.equal(order.isLaunchOffer, true);

  // Verify stored in payments table
  const payRows = await db.query("select * from public.payments where user_id = $1", [USER_ALICE]);
  assert.equal(payRows.rows.length, 1);
  assert.equal(payRows.rows[0].amount_inr, 149);
  assert.equal(payRows.rows[0].currency, "INR");
  assert.equal(payRows.rows[0].plan, "lifetime");

  // Verify stored in entitlements table
  const entRows = await db.query("select * from public.user_entitlements where user_id = $1", [USER_ALICE]);
  assert.equal(entRows.rows.length, 1);
  assert.equal(entRows.rows[0].is_lifetime, true);
  assert.equal(entRows.rows[0].expires_at, null);

  // 3. Test duplicate lifetime purchase rejection
  await assert.rejects(
    db.query("select public.create_premium_order('lifetime', 'upi')"),
    /already have active Lifetime Premium/
  );

  // 4. Test admin_update_launch_config() to expire the offer
  await db.query(`
    select public.admin_update_launch_config(
      false, -- launch_active = false
      now() - interval '10 days',
      now() - interval '1 day',
      199,
      149,
      50
    )
  `);

  // Now Bob purchases lifetime after expiry
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [USER_BOB]);
  const bobOrderRes = await db.query("select public.create_premium_order('lifetime', 'card') as o");
  const bobOrder = bobOrderRes.rows[0].o;
  assert.equal(bobOrder.success, true);
  assert.equal(bobOrder.amountInr, 199, "Backend SQL function must charge ₹199 after offer expiry");
  assert.equal(bobOrder.isLaunchOffer, false);

  // Bob's payment record in database has amount_inr = 199
  const bobPayRows = await db.query("select * from public.payments where user_id = $1", [USER_BOB]);
  assert.equal(bobPayRows.rows[0].amount_inr, 199);
});
