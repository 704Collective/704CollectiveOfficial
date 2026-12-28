import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resolvePerson } from "../_shared/resolvePerson.ts";
import { businessReferralPayoutsEnabled } from "../_shared/appSettings.ts";

/** Member-to-member business referral reward, in cents. */
const MEMBER_REFERRAL_AMOUNT_CENTS = 25000;
/** Ambassador reward for a business signup, in cents. */
const AMBASSADOR_BUSINESS_REWARD_CENTS = 12500;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function randomPublicId12(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

/**
 * approve-business-application
 *
 * Called from AdminApplicationsTab when admin clicks "Approve & Charge".
 * All DB writes are deferred to the end so that any Stripe failure leaves the
 * application in 'pending' state and the admin can safely retry.
 *
 * Flow:
 *  1.  Load application; idempotency-guard against double-approval
 *  2.  Load profile by profile_id (canonical link set at signup)
 *  3.  Retrieve SetupIntent and validate card was saved
 *  4.  Charge STRIPE_BUSINESS_PRICE_ID (monthly only) on that card
 *  5.  Only after the charge succeeds, set the card as the customer default
 *  6.  If existing social member: work out the credit for unused social days
 *  7.  Optionally create one-time coupon for that credit
 *  8.  Create business subscription with explicit payment method (credit on
 *      the first invoice only)
 *  9.  Validate subscription succeeded, then cancel the old social sub
 *      (no Stripe proration, no final invoice)
 * 10.  Update profile (member_type, subscription_id, etc.)
 * 11.  Ensure business_card row exists
 * 12.  Insert welcome posts on social + business feeds
 * 13.  Update application row last (status, approved_at, stripe_subscription_id, …)
 * 14.  Send approval email
 */

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY")!;
  // Leftovers from a failed attempt. Cleared in the catch if the charge never succeeded.
  let couponId: string | null = null;
  let createdSubscriptionId: string | null = null;
  let chargeSucceeded = false;

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Authorization: super_admin only - this function charges cards
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const token = authHeader.replace("Bearer ", "");
    const { data: { user: authedUser }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authedUser?.id) {
      return new Response(
        JSON.stringify({ error: "Invalid token" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const { data: authedProfile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", authedUser.id)
      .maybeSingle();
    if (!authedProfile || authedProfile.role !== "super_admin") {
      return new Response(
        JSON.stringify({ error: "Forbidden: super_admin required" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const SITE_URL = Deno.env.get("SITE_URL") ?? "https://704collective.com";

    const { application_id } = await req.json();
    if (!application_id) {
      return new Response(JSON.stringify({ error: "application_id required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("[APPROVE] Starting approval for application:", application_id);

    // ── Step 1: Load application ─────────────────────────────────────────────
    const { data: app, error: appErr } = await supabase
      .from("business_applications")
      .select("*")
      .eq("id", application_id)
      .single();

    if (appErr || !app) {
      return new Response(JSON.stringify({ error: "Application not found" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("[APPROVE] Application loaded:", app.id, "status:", app.status, "email:", app.email);

    // ── Step 2: Idempotency guard ────────────────────────────────────────────
    if (app.status !== "pending") {
      console.log("[APPROVE] Refusing to re-approve - current status:", app.status);
      return new Response(
        JSON.stringify({ error: `Application is already ${app.status} - cannot approve again` }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Server-verified card gate. The admin UI hides Approve until card_saved
    // is true; this refuses the same case if anyone calls the function directly.
    if (app.card_saved !== true) {
      console.log("[APPROVE] Refusing - card_saved is not true");
      return new Response(
        JSON.stringify({ error: "Card has not been saved on this application - cannot approve" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── Step 3: Load profile by profile_id ──────────────────────────────────
    if (!app.profile_id) {
      throw new Error("Application has no profile_id - cannot locate the applicant's account");
    }

    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", app.profile_id)
      .single();

    if (profileErr || !profile) {
      throw new Error(`Profile not found for profile_id ${app.profile_id} - applicant account may be missing`);
    }

    console.log("[APPROVE] Profile found:", profile.id, "member_type:", profile.member_type, "sub_status:", profile.subscription_status);

    // ── Step 4: Resolve Stripe customer ID ──────────────────────────────────
    const stripeCustomerId: string | null = profile.stripe_customer_id ?? app.stripe_customer_id ?? null;
    if (!stripeCustomerId) {
      throw new Error("No Stripe customer ID found on profile or application - card setup may be incomplete");
    }

    console.log("[APPROVE] stripeCustomerId:", stripeCustomerId);

    // ── Step 5: Retrieve SetupIntent and validate saved card ─────────────────
    if (!app.stripe_setup_intent_id) {
      throw new Error("No SetupIntent ID found on application - card was never saved");
    }

    console.log("[APPROVE] Retrieving SetupIntent:", app.stripe_setup_intent_id);

    const siRes = await fetch(
      `https://api.stripe.com/v1/setup_intents/${app.stripe_setup_intent_id}?expand[]=payment_method`,
      { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
    );
    const setupIntent = await siRes.json();

    const pmRaw = setupIntent.payment_method;
    console.log("[APPROVE] SetupIntent status:", setupIntent.status, "payment_method:", typeof pmRaw === "object" ? pmRaw?.id : pmRaw);

    if (setupIntent.status !== "succeeded" || !pmRaw) {
      throw new Error(
        `Card was not saved successfully - SetupIntent status is '${setupIntent.status}' (expected 'succeeded')`
      );
    }

    const paymentMethodId: string = typeof pmRaw === "string" ? pmRaw : pmRaw.id;
    console.log("[APPROVE] paymentMethodId:", paymentMethodId);

    // Customer default is set only after the business charge succeeds (step 11c).
    // Setting it here would replace a working social card with a card that may decline.

    // ── Step 7: Determine business price ID ──────────────────────────────────
    // Monthly only. STRIPE_BUSINESS_ANNUAL_PRICE_ID stays in env for labeling
    // existing payers and is not used to charge.
    const businessPriceId = Deno.env.get("STRIPE_BUSINESS_PRICE_ID") ?? "";

    if (!businessPriceId) {
      throw new Error("Business price ID not configured in environment");
    }

    console.log("[APPROVE] businessPriceId:", businessPriceId);

    // Fetch the business price so we can cap any proration credit
    const bPriceRes = await fetch(
      `https://api.stripe.com/v1/prices/${businessPriceId}`,
      { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
    );
    const bPrice = await bPriceRes.json();
    const businessPriceAmount: number = bPrice.unit_amount ?? 20000;
    console.log("[APPROVE] businessPriceAmount:", businessPriceAmount, "cents");

    // ── Step 8: Credit for existing social member ────────────────────────────
    // Only the credit is worked out here. The social subscription is cancelled
    // AFTER the business subscription is live (step 11b), so a failed business
    // charge never leaves the member without a membership.
    let proratedCredit = 0;
    // Set when a live social subscription must be cancelled once business is live.
    let socialSubToCancel: string | null = null;

    if (
      profile.member_type === "social" &&
      profile.subscription_status === "active" &&
      profile.subscription_id
    ) {
      console.log("[APPROVE] Active social member detected - fetching subscription for proration:", profile.subscription_id);

      const stripeRes = await fetch(
        `https://api.stripe.com/v1/subscriptions/${profile.subscription_id}?expand[]=items.data.price`,
        { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
      );
      const stripeSub = await stripeRes.json();

      // Current Stripe API versions carry the billing period on the
      // subscription item. Read it there first; fall back to the top-level
      // fields only when the item has none.
      const firstItem = stripeSub.items?.data?.[0];
      const itemHasPeriod = Boolean(firstItem?.current_period_start && firstItem?.current_period_end);
      const periodStart: number | null =
        (itemHasPeriod ? firstItem.current_period_start : stripeSub.current_period_start) ?? null;
      const periodEnd: number | null =
        (itemHasPeriod ? firstItem.current_period_end : stripeSub.current_period_end) ?? null;

      console.log(
        "[APPROVE] Social sub status:", stripeSub.status,
        "period:", periodStart, "->", periodEnd,
        "read from:", itemHasPeriod ? "item" : "top level"
      );

      // A subscription Stripe does not know, or one that has already ended, is
      // not an active social subscription: no credit, nothing to cancel.
      const socialIsLive =
        Boolean(stripeSub.id) &&
        stripeSub.status !== "canceled" &&
        stripeSub.status !== "incomplete_expired";

      if (!socialIsLive) {
        console.log(
          "[APPROVE] Social sub is not live in Stripe - no credit, nothing to cancel. Status:",
          stripeSub.status ?? stripeSub.error?.code ?? "unknown"
        );
      } else if (!periodStart || !periodEnd) {
        // Stop before any charge rather than upgrade a member with no credit
        // or leave two subscriptions running.
        throw new Error(
          `Could not read the billing period of social subscription ${profile.subscription_id} - approval stopped before any charge`
        );
      } else {
        socialSubToCancel = profile.subscription_id;

        const nowSec = Math.floor(Date.now() / 1000);
        const totalDaysInPeriod = (periodEnd - periodStart) / 86400;
        const daysRemaining = Math.max(0, (periodEnd - nowSec) / 86400);

        // Use the actual subscription unit_amount rather than a hardcoded price
        const unitAmount: number = firstItem?.price?.unit_amount ?? 3000;
        console.log(
          "[APPROVE] Social sub unit_amount:", unitAmount,
          "totalDaysInPeriod:", totalDaysInPeriod.toFixed(2),
          "daysRemaining:", daysRemaining.toFixed(2),
          "nowSec:", nowSec
        );

        const dailyRate = unitAmount / totalDaysInPeriod;
        proratedCredit = Math.round(dailyRate * daysRemaining);
        // Cap: coupon must never equal or exceed the new charge
        proratedCredit = Math.min(proratedCredit, businessPriceAmount - 1);
        console.log("[APPROVE] proratedCredit (after cap):", proratedCredit, "cents");
      }
    }

    // ── Step 9: Create proration coupon ──────────────────────────────────────
    if (proratedCredit > 0) {
      console.log("[APPROVE] Creating proration coupon for", proratedCredit, "cents");
      const couponRes = await fetch("https://api.stripe.com/v1/coupons", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          amount_off: proratedCredit.toString(),
          currency: "usd",
          duration: "once",
          name: "Social membership proration credit",
        }).toString(),
      });
      const coupon = await couponRes.json();
      if (coupon.id) {
        couponId = coupon.id;
        console.log("[APPROVE] Coupon created:", couponId);
      } else {
        // No coupon means the credit cannot come off the first invoice. Stop
        // before any charge; the social subscription is untouched.
        console.error("[APPROVE] Coupon creation failed:", JSON.stringify(coupon));
        throw new Error(
          `Could not create the social membership credit in Stripe (${coupon?.error?.message ?? "unknown error"}) - approval stopped before any charge`
        );
      }
    }

    // ── Step 10: Create business subscription ────────────────────────────────
    // A prior attempt may already have an active business sub (charge succeeded,
    // a later DB write failed). Reuse it. Never bill the same card twice.
    // deno-lint-ignore no-explicit-any
    let sub: any = null;
    const existingListRes = await fetch(
      `https://api.stripe.com/v1/subscriptions?customer=${encodeURIComponent(stripeCustomerId)}&status=active&limit=10`,
      { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
    );
    const existingList = await existingListRes.json();
    const reusable = (existingList.data ?? []).find((s: { items?: { data?: Array<{ price?: { id?: string } }> } }) =>
      (s.items?.data ?? []).some((it) => it.price?.id === businessPriceId)
    );
    if (reusable) {
      sub = reusable;
      chargeSucceeded = reusable.status === "active" || reusable.status === "trialing";
      console.log("[APPROVE] Reusing existing active business subscription:", reusable.id);
    } else {
      console.log("[APPROVE] Creating business subscription - customer:", stripeCustomerId, "price:", businessPriceId);

      const subBody = new URLSearchParams({
        customer: stripeCustomerId,
        "items[0][price]": businessPriceId,
        default_payment_method: paymentMethodId,
        payment_behavior: "default_incomplete",
        "payment_settings[save_default_payment_method]": "on_subscription",
      });
      // expand latest_invoice.payment_intent so we can inspect the charge result
      subBody.append("expand[]", "latest_invoice.payment_intent");
      // One-time amount-off credit on the first invoice only. Stripe API
      // versions from 2025-03-31.basil on take it through `discounts`; the
      // old top-level `coupon` parameter is gone.
      if (couponId) subBody.set("discounts[0][coupon]", couponId);

      const subRes = await fetch("https://api.stripe.com/v1/subscriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: subBody.toString(),
      });
      sub = await subRes.json();
      if (sub.id) createdSubscriptionId = sub.id;
    }

    const invoiceId =
      typeof sub.latest_invoice === "string"
        ? sub.latest_invoice
        : sub.latest_invoice?.id ?? null;
    let piStatus = sub.latest_invoice?.payment_intent?.status ?? "unknown";
    console.log(
      "[APPROVE] Subscription response - id:", sub.id,
      "status:", sub.status,
      "invoice:", invoiceId,
      "invoice pi_status:", piStatus
    );

    // ── Step 11: Validate subscription result ────────────────────────────────
    const newSubscriptionId: string | null = sub.id ?? null;

    if (!newSubscriptionId) {
      throw new Error(`Stripe did not return a subscription ID. Response: ${JSON.stringify(sub)}`);
    }

    // Stripe's 2025+ invoice object no longer hangs payment_intent on the
    // invoice root. default_incomplete therefore returns status 'incomplete'
    // with an open invoice for the configured monthly price that still has to
    // be collected. Pay it with the card already on the customer — same
    // charge, same proration coupon if one was attached. Amount and price id
    // are untouched.
    if (sub.status !== "active" && sub.status !== "trialing" && invoiceId) {
      console.log("[APPROVE] Collecting first invoice:", invoiceId);
      const payRes = await fetch(`https://api.stripe.com/v1/invoices/${invoiceId}/pay`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          off_session: "true",
          payment_method: paymentMethodId,
        }).toString(),
      });
      const paid = await payRes.json();
      console.log("[APPROVE] Invoice pay status:", paid.status, "paid:", paid.amount_paid);
      if (!payRes.ok) {
        throw new Error(paid?.error?.message ?? "Invoice payment failed");
      }

      const subRefresh = await fetch(
        `https://api.stripe.com/v1/subscriptions/${newSubscriptionId}`,
        { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
      );
      sub = await subRefresh.json();
      piStatus = paid.status ?? piStatus;
      console.log("[APPROVE] Subscription after invoice pay:", sub.status);
    }

    if (sub.status !== "active" && sub.status !== "trialing") {
      if (piStatus === "requires_action") {
        throw new Error(
          "Card requires authentication - applicant needs to re-confirm their card before approval"
        );
      }
      throw new Error(
        `Subscription creation failed with status '${sub.status}' (payment_intent status: ${piStatus})`
      );
    }

    console.log("[APPROVE] Subscription is active:", newSubscriptionId);
    chargeSucceeded = true;

    // ── Step 11c: Charge succeeded. Now the new card may become the customer default.
    console.log("[APPROVE] Setting default payment method on customer");
    const custUpdateRes = await fetch(
      `https://api.stripe.com/v1/customers/${stripeCustomerId}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          "invoice_settings[default_payment_method]": paymentMethodId,
        }).toString(),
      }
    );
    const custUpdate = await custUpdateRes.json();
    console.log("[APPROVE] Customer default PM set:", custUpdate.invoice_settings?.default_payment_method);

    // ── Step 11b: Real credit applied, then cancel the social subscription ───
    // The credit told to the admin, the member and the logs is what Stripe
    // actually took off the first invoice, not the estimate from step 8.
    let appliedCredit = 0;
    let firstChargeCents = 0;
    if (invoiceId) {
      try {
        const invRes = await fetch(
          `https://api.stripe.com/v1/invoices/${invoiceId}`,
          { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
        );
        const inv = await invRes.json();
        if (!invRes.ok) throw new Error(inv?.error?.message ?? `HTTP ${invRes.status}`);
        firstChargeCents = typeof inv.amount_paid === "number" ? inv.amount_paid : (inv.total ?? 0);
        appliedCredit = (inv.total_discount_amounts ?? []).reduce(
          (sum: number, d: { amount?: number }) => sum + (d.amount ?? 0),
          0
        );
        console.log(
          "[APPROVE] Credit applied on first invoice:", appliedCredit, "cents.",
          "First charge:", firstChargeCents, "cents.",
          "Invoice", invoiceId, "subtotal:", inv.subtotal, "total:", inv.total
        );
      } catch (invErr) {
        // The coupon was attached at creation, so its amount is the best record left.
        appliedCredit = couponId && !reusable ? proratedCredit : 0;
        firstChargeCents = Math.max(0, businessPriceAmount - appliedCredit);
        console.error(
          "[APPROVE] LOUD: could not read invoice", invoiceId, "to confirm the credit:", String(invErr),
          "- reporting", appliedCredit, "cents"
        );
      }
      if (couponId && !reusable && appliedCredit !== proratedCredit) {
        console.error(
          "[APPROVE] LOUD: credit applied", appliedCredit, "cents differs from credit worked out", proratedCredit, "cents"
        );
      }
    }

    // Business is live and paid. Only now cancel the social subscription:
    // immediately, with Stripe proration off and no final invoice, so Stripe
    // adds no second credit or refund on top of the coupon. A failure here is
    // not rolled back; it is logged and returned as a warning for a manual cancel.
    let socialCancelWarning: string | null = null;
    if (socialSubToCancel) {
      console.log("[APPROVE] Cancelling social subscription (no proration, no final invoice):", socialSubToCancel);
      try {
        const cancelRes = await fetch(
          `https://api.stripe.com/v1/subscriptions/${socialSubToCancel}`,
          {
            method: "DELETE",
            headers: {
              Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ prorate: "false", invoice_now: "false" }).toString(),
          }
        );
        const cancelResult = await cancelRes.json();
        if (cancelRes.ok && cancelResult.status === "canceled") {
          console.log("[APPROVE] Social sub cancelled:", socialSubToCancel);
        } else {
          socialCancelWarning =
            `Social subscription ${socialSubToCancel} was NOT cancelled and still needs a manual cancel in Stripe (` +
            `${cancelResult?.error?.message ?? `status ${cancelResult?.status ?? "unknown"}`})`;
        }
      } catch (cancelErr) {
        socialCancelWarning =
          `Social subscription ${socialSubToCancel} was NOT cancelled and still needs a manual cancel in Stripe (${String(cancelErr)})`;
      }
      if (socialCancelWarning) {
        console.error("[APPROVE] LOUD:", socialCancelWarning);
      }
    }

    // ── Step 12: Update profile ──────────────────────────────────────────────
    // These are the fields the member portal actually gates on: member_type
    // decides the business experience, subscription_status decides active
    // access, and application_status must stop being 'pending' or middleware
    // keeps redirecting to /pending-review.
    const nowIso = new Date().toISOString();

    console.log("[APPROVE] Updating profile:", profile.id);
    const profileUpdates: Record<string, unknown> = {
      member_type: "business",
      subscription_status: "active",
      stripe_customer_id: stripeCustomerId,
      subscription_id: newSubscriptionId,
      // profiles.application_status vocabulary is accepted/denied/waitlist/pending.
      // business_applications.status uses approved; the sync trigger maps it.
      application_status: "accepted",
      // Set once, on the day they actually became a member.
      ...(profile.member_since ? {} : { member_since: nowIso }),
    };
    const { error: profileUpdateErr } = await supabase
      .from("profiles")
      .update(profileUpdates)
      .eq("id", profile.id);
    if (profileUpdateErr) {
      console.error("[APPROVE] Profile update error:", profileUpdateErr.message);
      throw new Error(`Failed to update profile: ${profileUpdateErr.message}`);
    }

    // ── Step 12b: people row ─────────────────────────────────────────────────
    // Same convention as the shipped paying-member path in stripe-webhook: the
    // shared resolver owns find-or-create, so an existing person is adopted and
    // healed rather than duplicated, and auth_user_id is the link (the mirror
    // trigger fills metadata.profile_id from it). Non-blocking: the member is
    // already provisioned and paid, and a missing people row is a fixable state.
    let personId: string | null = null;
    try {
      const resolved = await resolvePerson(supabase, {
        authUserId: profile.id,
        email: profile.email ?? app.email,
        profile: {
          id: profile.id,
          email: profile.email ?? app.email,
          full_name: profile.full_name ?? `${app.first_name} ${app.last_name}`.trim(),
          phone: profile.phone ?? app.phone,
          member_type: "business",
          subscription_status: "active",
        },
        nameHint: `${app.first_name ?? ""} ${app.last_name ?? ""}`.trim() || undefined,
        phoneHint: app.phone ?? undefined,
        source: "approve_business_application",
        mint: true,
      });

      personId = resolved.personId;
      console.log("[APPROVE] people resolve:", { personId, via: resolved.via, healed: resolved.healed });

      if (personId) {
        const { data: existingPerson } = await supabase
          .from("people")
          .select("roles")
          .eq("id", personId)
          .maybeSingle();

        const roles: string[] = existingPerson?.roles ?? [];
        if (!roles.includes("member")) roles.push("member");

        const { error: personStampErr } = await supabase
          .from("people")
          .update({
            roles,
            member_tier: "business",
            member_status: "active",
            stripe_customer_id: stripeCustomerId,
            ...(resolved.via === "minted" ? { joined_at: nowIso } : {}),
            updated_at: nowIso,
          })
          .eq("id", personId);

        if (personStampErr) {
          console.error("[APPROVE] people stamp failed (non-blocking):", personStampErr.message);
        } else {
          console.log("[APPROVE] people row stamped business/active:", personId);
        }
      } else {
        console.error("[APPROVE] LOUD: could not resolve or mint a people row for", profile.id);
      }
    } catch (personErr) {
      console.error("[APPROVE] people provisioning failed (non-blocking):", String(personErr));
    }

    // ── Step 13: Ensure business_card row exists ─────────────────────────────
    const { data: existingCard } = await supabase
      .from("business_cards")
      .select("id")
      .eq("user_id", profile.id)
      .maybeSingle();

    if (!existingCard) {
      console.log("[APPROVE] Creating business_card for user:", profile.id);
      const { error: cardErr } = await supabase.from("business_cards").insert({
        user_id: profile.id,
        public_id: randomPublicId12(),
        full_name: profile.full_name ?? `${app.first_name} ${app.last_name}`,
        email: profile.email ?? app.email,
        phone: profile.phone ?? app.phone,
        avatar_url: profile.avatar_url ?? null,
        title: null,
        company: null,
        linkedin_url: null,
        website_url: null,
      });
      if (cardErr) {
        console.error("[APPROVE] business_card insert error (non-blocking):", cardErr.message);
      } else {
        console.log("[APPROVE] business_card created");
      }
    } else {
      console.log("[APPROVE] business_card already exists for user:", profile.id);
    }

    // ── Step 14: Welcome posts on social + business feeds ────────────────────
    const firstName = (app.first_name || "").trim() || "there";
    const welcomeContent = `Welcome ${firstName}! Just joined 704 Business - say hi below.`;
    const imageUrls = profile.avatar_url ? [profile.avatar_url] : [];

    const { error: postsErr } = await supabase.from("posts").insert([
      { author_id: profile.id, feed_type: "social",   content: welcomeContent, image_urls: imageUrls, created_at: nowIso },
      { author_id: profile.id, feed_type: "business", content: welcomeContent, image_urls: imageUrls, created_at: nowIso },
    ]);
    if (postsErr) {
      console.error("[APPROVE] Welcome feed posts failed (non-blocking):", postsErr.message);
    } else {
      console.log("[APPROVE] Welcome posts created on social + business feeds");
    }

    // ── Step 15: Update application row (LAST — all fields atomically) ───────
    console.log("[APPROVE] Marking application as approved:", application_id);
    const { error: appUpdateErr } = await supabase
      .from("business_applications")
      .update({
        status: "approved",
        approved_at: nowIso,
        reviewed_at: nowIso,
        decision_email_sent_at: nowIso,
        stripe_subscription_id: newSubscriptionId,
        stripe_payment_method_id: paymentMethodId,
        card_saved: true,
      })
      .eq("id", application_id);
    if (appUpdateErr) {
      // Log but don't throw — Stripe + profile are already updated; this is cosmetic
      console.error("[APPROVE] Application status update error (non-blocking):", appUpdateErr.message);
    }

    // ── Step 15b: Ambassador referral ledger ─────────────────────────────────
    // Always record who referred whom. While business_referral_payouts_enabled
    // is false, amount is 0 and payout_status is 'disabled' so the cron never
    // selects the row. Flipping the flag on later does not backfill these rows.
    const payoutsOn = await businessReferralPayoutsEnabled(supabase);
    if (app.ambassador_id && app.referral_code) {
      const { data: existingAmbRef } = await supabase
        .from("ambassador_referrals")
        .select("id")
        .eq("stripe_subscription_id", newSubscriptionId)
        .maybeSingle();

      if (existingAmbRef) {
        console.log("[APPROVE] ambassador_referrals row already exists, skipping:", existingAmbRef.id);
      } else {
        const { data: ambRef, error: ambRefErr } = await supabase
          .from("ambassador_referrals")
          .insert({
            ambassador_id: app.ambassador_id,
            referred_profile_id: profile.id,
            referred_email: app.email,
            referred_full_name: `${app.first_name ?? ""} ${app.last_name ?? ""}`.trim() || null,
            referred_person_id: personId,
            tier: "business",
            reward_cents: payoutsOn ? AMBASSADOR_BUSINESS_REWARD_CENTS : 0,
            status: "signed_up",
            referral_code: app.referral_code,
            stripe_subscription_id: newSubscriptionId,
            referred_at: nowIso,
            payout_status: payoutsOn ? "pending" : "disabled",
          })
          .select("id")
          .maybeSingle();

        if (ambRefErr) {
          console.error("[APPROVE] ambassador_referrals insert failed (non-blocking):", ambRefErr.message);
        } else {
          console.log("[APPROVE] ambassador_referrals row created:", ambRef?.id, "sub:", newSubscriptionId);
        }
      }
    }

    // ── Step 15c: Member referral ledger ─────────────────────────────────────
    // Only the reviewer's confirmed choice pays. An unconfirmed auto-match is a
    // suggestion, so it credits nobody. A referral is a bonus, never a gate:
    // a failure here must not affect a membership that is already paid for.
    if (app.confirmed_referrer_profile_id) {
      if (app.confirmed_referrer_profile_id === profile.id) {
        console.error("[APPROVE] LOUD: confirmed referrer is the applicant, refusing to write ledger row");
      } else {
        const { data: referrer } = await supabase
          .from("profiles")
          .select("id, full_name, email")
          .eq("id", app.confirmed_referrer_profile_id)
          .maybeSingle();

        const { data: ledgerRow, error: ledgerErr } = await supabase
          .from("referrals")
          .insert({
            referred_profile_id: profile.id,
            referred_application_id: app.id,
            referrer_profile_id: app.confirmed_referrer_profile_id,
            amount_cents: payoutsOn ? MEMBER_REFERRAL_AMOUNT_CENTS : 0,
            status: "pending",
            stripe_subscription_id: newSubscriptionId,
            // Display snapshot for /admin/referrals, frozen at approval time.
            referrer_name: referrer?.full_name ?? null,
            referrer_email: referrer?.email ?? null,
            referred_name: `${app.first_name ?? ""} ${app.last_name ?? ""}`.trim() || null,
            referred_email: app.email,
            payout_status: payoutsOn ? "pending" : "disabled",
          })
          .select("id")
          .maybeSingle();

        if (ledgerErr) {
          // 23505 means the unique index on referred_application_id caught a
          // retry. That is the guard working, not a failure.
          if ((ledgerErr as { code?: string }).code === "23505") {
            console.log("[APPROVE] referrals ledger row already exists for this application, skipping");
          } else {
            console.error("[APPROVE] referrals ledger insert failed (non-blocking):", ledgerErr.message);
          }
        } else {
          console.log(
            "[APPROVE] referrals ledger row created:", ledgerRow?.id,
            "referrer:", app.confirmed_referrer_profile_id,
            "sub:", newSubscriptionId
          );
        }
      }
    }

    // ── Step 16: Send approval email ─────────────────────────────────────────
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const creditNoteHtml =
      appliedCredit > 0
        ? `<p>Your social membership credit of $${(appliedCredit / 100).toFixed(2)} has been applied to your first month.</p>`
        : undefined;

    console.log(
      "[APPROVE] Sending approval email to:", app.email,
      "credit line:", appliedCredit > 0 ? `$${(appliedCredit / 100).toFixed(2)}` : "none"
    );
    const emailRes = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        to: app.email,
        template: "business-membership-approved",
        data: {
          firstName: (app.first_name || "there").trim(),
          creditNoteHtml,
          origin: SITE_URL,
        },
      }),
    });
    if (!emailRes.ok) {
      console.error("[APPROVE] send-email returned", emailRes.status, "(non-blocking)");
    } else {
      console.log("[APPROVE] Approval email sent");
    }

    console.log(
      "[APPROVE] Approval complete for application:", application_id,
      "subscription:", newSubscriptionId,
      "credit applied:", appliedCredit, "cents",
      socialCancelWarning ? "WARNING: social subscription still needs a manual cancel" : ""
    );

    return new Response(
      JSON.stringify({
        success: true,
        subscription_id: newSubscriptionId,
        prorated_credit_cents: appliedCredit,
        first_charge_cents: firstChargeCents,
        ...(socialCancelWarning ? { warning: socialCancelWarning } : {}),
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("[APPROVE] approve-business-application error:", err);
    // A failed charge must not leave a coupon sitting unused, and must not leave
    // an incomplete business subscription that a retry could confuse with success.
    if (!chargeSucceeded) {
      if (createdSubscriptionId) {
        try {
          const cancelRes = await fetch(
            `https://api.stripe.com/v1/subscriptions/${createdSubscriptionId}`,
            { method: "DELETE", headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
          );
          console.log("[APPROVE] Cleaned up incomplete subscription:", createdSubscriptionId, "HTTP", cancelRes.status);
        } catch (cleanErr) {
          console.error("[APPROVE] LOUD: could not cancel incomplete subscription", createdSubscriptionId, String(cleanErr));
        }
      }
      if (couponId) {
        try {
          const delRes = await fetch(
            `https://api.stripe.com/v1/coupons/${couponId}`,
            { method: "DELETE", headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
          );
          console.log("[APPROVE] Cleaned up unused coupon:", couponId, "HTTP", delRes.status);
        } catch (cleanErr) {
          console.error("[APPROVE] LOUD: could not delete unused coupon", couponId, String(cleanErr));
        }
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
