# Pravix Premium, Payments & Entitlements Engine

This document details the pricing model, lifetime membership launch offer, automated Razorpay payment gateway, manual UPI verification, and entitlement persistence in **Pravix Desktop Music Player**.

---

## 1. Membership Model & Launch Offer

Pravix features a **Lifetime VIP Membership** model that eliminates recurring monthly subscriptions:

* **Launch Offer Price:** ₹149 (discounted by ₹50 from regular ₹199).
* **Launch Deadlines & Authoritative Clock:**
  * System time is enforced by the server in the **Asia/Kolkata (IST)** timezone.
  * Local system clock tampering does not manipulate launch pricing.
* **Price grandfathering:** Once a user purchases a Lifetime membership, their entitlement never expires, even if the price increases.
* **VIP Perks:**
  * Unrestricted access to all audio streaming bitrates (`lossless`, `high`).
  * **1.5x Multiplier** on all Listening Competition XP points and Leaderboard rankings.
  * Golden VIP badge rendered across profile avatars and cards.

---

## 2. Payment Gateway Infrastructure

Pravix supports both automated online checkout and direct peer-to-peer UPI transfers:

```mermaid
flowchart TD
    UserCheckout["User Clicks 'Upgrade to Lifetime VIP'"] --> ChooseMethod{"Payment Method"}
    
    ChooseMethod -->|Online Card / NetBanking / UPI| RazorpayFlow["Razorpay Gateway (In-App Checkout Window)"]
    ChooseMethod -->|Direct QR / Manual UPI| ManualUPI["UPI QR (prince6219@axl) & UTR Input"]
    
    RazorpayFlow --> RazorpayVerify{"HMAC-SHA256 Signature Valid?"}
    RazorpayVerify -->|Yes| ActivateVIP["Instantly Grant Lifetime VIP Entitlement"]
    RazorpayVerify -->|No| FailPay["Reject Tampered Signature"]
    
    ManualUPI --> PendingQueue["Pending Approvals Queue (Supabase pending_payments)"]
    PendingQueue --> AdminReview["Admin Dashboard Review by Prince Kumar"]
    AdminReview -->|Approve| ActivateVIP
    AdminReview -->|Reject| MarkFailed["Mark Failed with Reason"]
    
    ActivateVIP --> LocalEntitlements["Local Entitlements (persist.ts)"]
    ActivateVIP --> CloudEntitlements["Supabase user_entitlements Table"]
```

---

## 3. Cryptographic Verification Mechanics

### Razorpay Online Gateway (`electron/razorpay.ts`)
* Opens a secure, isolated Electron modal window displaying the official Razorpay checkout page.
* **Signature Verification:** Validates `razorpay_payment_id`, `razorpay_order_id`, and `razorpay_signature` using HMAC-SHA256 against the backend secret:
  ```ts
  const hmac = crypto.createHmac("sha256", keySecret);
  hmac.update(`${orderId}|${paymentId}`);
  const expectedSignature = hmac.digest("hex");
  if (expectedSignature !== signature) {
    throw new Error("Security verification failed: invalid signature");
  }
  ```

### C. Direct UPI & 12-Digit UTR Approvals (`electron/premium.ts`)
* Users who prefer direct UPI scan the official QR code (`prince6219@axl`).
* After transferring funds, the user inputs their bank's **12-digit UTR (Unique Transaction Reference)** number.
* The order enters a pending state in Supabase (`pending_payments`).
* The administrator (Prince Kumar) verifies the bank balance and clicks **`[Approve & Activate]`** in the Admin Dashboard, which grants the Lifetime VIP entitlement across all of the user's logged-in devices.

---

## 4. Entitlements Storage & Offline Resilience

* **Local Cache (`persist.ts`):** Entitlements are cached in `data/user-entitlements.json`. Users retain VIP perks even if launching the app completely offline without an internet connection.
* **Cloud Sync:** Authenticated sessions sync entitlements automatically against the `user_entitlements` table in Supabase.
