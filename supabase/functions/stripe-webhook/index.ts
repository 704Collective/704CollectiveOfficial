import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { resolvePerson } from "../_shared/resolvePerson.ts";
import { businessReferralPayoutsEnabled } from "../_shared/appSettings.ts";
import { compedReason } from "../_shared/compedMember.ts";
import { needsPayoutSetup, resolveMemberPayoutDestination } from "../_shared/memberPayoutDestination.ts";
import { cascadeEnvFromDeno, futureOnly, sendMembershipCancelledEmail, voidAllCredentialsForPerson, type VoidedRsvp } from "../_shared/credentialCascade.ts";
import {
  LISTING_PAYMENT_TYPE,
  invoiceProductId,
  invoiceSubscriptionId,
  isListingProduct,
  isListingSubscription,
  subscriptionProductId,
} from "../_shared/stripeProducts.ts";

const log = (step: string, details?: unknown) => {
  const d = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[STRIPE-WEBHOOK] ${step}${d}`);
};

// ── helpers ──────────────────────────────────────────────────────────────

function getStripe() {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY not set");
  return new Stripe(key, { apiVersion: "2025-08-27.basil" });
}

function getSupabaseAdmin() {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY not set");
  return createClient(url, key);
}

/** Find profile(s) by stripe_customer_id. Returns first non-deleted match or null. */
async function findProfileByCustomerId(
  supabase: ReturnType<typeof createClient>,
  stripeCustomerId: string
) {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("stripe_customer_id", stripeCustomerId)
    .is("deleted_at", null);

  if (error) {
    log("Profile lookup error", { error: error.message });
    return null;
  }
  if (!data || data.length === 0) {
    // Check if there's a deleted profile for logging purposes
    const { data: deletedData } = await supabase
      .from("profiles")
      .select("id, deleted_at")
      .eq("stripe_customer_id", stripeCustomerId)
      .not("deleted_at", "is", null)
      .limit(1);

    if (deletedData && deletedData.length > 0) {
      log("Skipping webhook - profile is soft-deleted", {
        stripeCustomerId,
        profileId: deletedData[0].id,
        deletedAt: deletedData[0].deleted_at,
      });
    }
    return null;
  }
  if (data.length > 1) {
    log("WARNING: multiple profiles share stripe_customer_id", {
      stripeCustomerId,
      count: data.length,
    });
  }
  return data[0];
}

/** Insert a payment row, gracefully handling duplicate stripe_event_id. */
/** Welcome post for brand-new social members (checkout.session.completed). */
async function insertNewSocialMemberWelcomePost(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  fallbackName: string
) {
  const { data: p, error: fetchErr } = await supabase
    .from("profiles")
    .select("full_name, avatar_url")
    .eq("id", userId)
    .maybeSingle();

  if (fetchErr) {
    log("Welcome feed post: profile fetch failed (non-blocking)", { error: fetchErr.message });
    return;
  }

  const firstName = (p?.full_name || fallbackName || "").trim().split(/\s+/)[0] || "there";
  const content =
    `🎉 Welcome ${firstName} to 704 Collective! They just joined the community - drop a hello below and make them feel at home!`;
  const image_urls = p?.avatar_url ? [p.avatar_url] : [];

  const { error: postErr } = await supabase.from("posts").insert({
    author_id: userId,
    feed_type: "social",
    content,
    image_urls,
    created_at: new Date().toISOString(),
  });

  if (postErr) {
    log("Welcome feed post insert failed (non-blocking)", { error: postErr.message });
  } else {
    log("Welcome feed post created for new social member", { userId });
  }
}

async function insertPayment(
  supabase: ReturnType<typeof createClient>,
  payment: Record<string, unknown>
) {
  const { error } = await supabase.from("payments").insert(payment);
  if (error) {
    // unique constraint on stripe_event_id → already logged
    if (error.code === "23505") {
      log("Payment already recorded (duplicate), skipping");
      return;
    }
    log("Payment insert error (non-blocking)", { error: error.message });
  }
}
// ── Wave H2: the listing path ─────────────────────────────────────────────
// A subscription whose product is STRIPE_LISTING_PRODUCT_ID is a paid hub
// listing, not a membership. These handlers touch ONLY network_listings
// (billing_status) and payments (payment_type='listing'). They never read or
// write profiles, people, hub seats, or referral ledgers. A missing listing row
// is logged and skipped - never thrown - so Stripe never retries a listing
// event into the membership machinery.

type ListingBillingStatus = "active" | "past_due" | "canceled";

async function findListingBySubscription(
  supabase: ReturnType<typeof createClient>,
  stripeSubscriptionId: string | null,
): Promise<{ id: string; owner_profile_id: string | null; billing_status: string | null } | null> {
  if (!stripeSubscriptionId) return null;
  const { data, error } = await supabase
    .from("network_listings")
    .select("id, owner_profile_id, billing_status")
    .eq("stripe_subscription_id", stripeSubscriptionId)
    .maybeSingle();
  if (error) {
    log("[listing] lookup failed (skipping)", { stripeSubscriptionId, error: error.message });
    return null;
  }
  return (data as { id: string; owner_profile_id: string | null; billing_status: string | null } | null) ?? null;
}

async function setListingBillingStatus(
  supabase: ReturnType<typeof createClient>,
  listingId: string,
  status: ListingBillingStatus,
  source: string,
) {
  const { error } = await supabase
    .from("network_listings")
    .update({ billing_status: status })
    .eq("id", listingId);
  if (error) log("[listing] billing_status update failed (non-blocking)", { listingId, status, source, error: error.message });
  else log("[listing] billing_status set", { listingId, status, source });
}

async function handleListingInvoice(
  event: Stripe.Event,
  invoice: Stripe.Invoice,
  supabase: ReturnType<typeof createClient>,
  outcome: "succeeded" | "failed",
) {
  const subscriptionId = invoiceSubscriptionId(invoice);
  const listing = await findListingBySubscription(supabase, subscriptionId);
  if (!listing) {
    log("[listing] no network_listings row for subscription - skipping", { event: event.type, subscriptionId });
    return;
  }
  await setListingBillingStatus(supabase, listing.id, outcome === "succeeded" ? "active" : "past_due", event.type);
  const stripeCustomerId = typeof invoice.customer === "string" ? invoice.customer : (invoice.customer as Stripe.Customer)?.id || null;
  // Wave H4: idempotent per invoice, not just per event id — a redelivery under
  // a fresh event id must not double-log the payment.
  if (invoice.id) {
    const { data: priorRows } = await supabase
      .from("payments")
      .select("id")
      .eq("payment_type", LISTING_PAYMENT_TYPE)
      .eq("status", outcome)
      .contains("metadata", { stripe_invoice_id: invoice.id })
      .limit(1);
    if (priorRows && priorRows.length > 0) {
      log("[listing] payment already recorded for invoice - replay, skipping", { invoiceId: invoice.id, paymentId: priorRows[0].id });
      return;
    }
  }
  await insertPayment(supabase, {
    user_id: listing.owner_profile_id,
    stripe_customer_id: stripeCustomerId,
    stripe_event_id: event.id,
    amount: outcome === "succeeded" ? (invoice.amount_paid || 0) : (invoice.amount_due || 0),
    currency: invoice.currency || "usd",
    status: outcome,
    payment_type: LISTING_PAYMENT_TYPE,
    description: outcome === "succeeded" ? "Listing subscription payment" : "Failed listing payment",
    metadata: { listing_id: listing.id, stripe_subscription_id: subscriptionId, stripe_invoice_id: invoice.id ?? null },
  });
}

async function handleListingSubscriptionChange(
  event: Stripe.Event,
  subscription: Stripe.Subscription,
  supabase: ReturnType<typeof createClient>,
) {
  const listing = await findListingBySubscription(supabase, subscription.id);
  if (!listing) {
    log("[listing] no network_listings row for subscription - skipping", { event: event.type, subscriptionId: subscription.id });
    return;
  }
  const map: Record<string, ListingBillingStatus> = {
    active: "active",
    trialing: "active",
    past_due: "past_due",
    unpaid: "past_due",
    canceled: "canceled",
  };
  const status: ListingBillingStatus | undefined =
    event.type === "customer.subscription.deleted" ? "canceled" : map[subscription.status];
  if (!status) {
    log("[listing] unmapped subscription status - skipping", { status: subscription.status });
    return;
  }
  await setListingBillingStatus(supabase, listing.id, status, event.type);
}

// ── Wave H4: first listing payment -> account + draft listing ─────────────
const HUB_NAMES: Record<string, string> = { reset: "The Reset", nest: "The Nest", foundry: "The Foundry", experience: "The Experience", enterprise: "The Enterprise", hall: "The Hall", lab: "The Lab" };

function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "listing";
}

/**
 * checkout.session.completed for the listing product. Creates (or attaches
 * to) the owner account, creates the draft network_listings row with the rate
 * lock, stamps the application. Never touches subscription_status,
 * member_type of an existing profile, people, hub seats or referrals.
 * Idempotent on application.converted_listing_id and on
 * network_listings.stripe_subscription_id.
 */
async function handleListingCheckout(
  event: Stripe.Event,
  session: Stripe.Checkout.Session,
  supabase: ReturnType<typeof createClient>,
) {
  const applicationId = session.metadata?.application_id ?? null;
  const stripeCustomerId = typeof session.customer === "string" ? session.customer : (session.customer as Stripe.Customer)?.id ?? null;
  const subscriptionId = typeof session.subscription === "string" ? session.subscription : (session.subscription as Stripe.Subscription)?.id ?? null;
  if (!applicationId) { log("[listing-checkout] no application_id in session metadata - skipping", { sessionId: session.id }); return; }
  if (!subscriptionId || !stripeCustomerId) { log("[listing-checkout] missing subscription/customer - skipping", { sessionId: session.id }); return; }

  // Idempotency 1: a listing already exists for this subscription.
  const { data: existingListing } = await supabase.from("network_listings").select("id").eq("stripe_subscription_id", subscriptionId).maybeSingle();
  if (existingListing) { log("[listing-checkout] listing already exists for subscription - replay, skipping", { listingId: existingListing.id }); return; }

  const { data: app, error: appErr } = await supabase
    .from("network_listing_applications")
    .select("id, business_name, hub, category_text, contact_name, contact_email, contact_phone, website_url, instagram, converted_listing_id")
    .eq("id", applicationId)
    .maybeSingle();
  if (appErr || !app) { log("[listing-checkout] application not found - skipping", { applicationId }); return; }
  // Idempotency 2: application already converted.
  if (app.converted_listing_id) { log("[listing-checkout] application already converted - replay, skipping", { applicationId, listingId: app.converted_listing_id }); return; }

  const email = (session.customer_details?.email || app.contact_email || "").trim().toLowerCase();
  if (!email) { log("[listing-checkout] no email - skipping", { applicationId }); return; }

  // ── owner account: attach to an existing profile (member_type untouched) or create a listing account ──
  let ownerId: string | null = null;
  let ownerMode: "attached" | "created" = "attached";
  const { data: existingProfile } = await supabase.from("profiles").select("id, member_type").eq("email", email).is("deleted_at", null).maybeSingle();
  if (existingProfile) {
    ownerId = existingProfile.id;
    log("[listing-checkout] attaching listing to existing profile (member_type untouched)", { ownerId, member_type: existingProfile.member_type });
  } else {
    ownerMode = "created";
    const created = await supabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: app.contact_name ?? app.business_name, member_type: "listing" },
    });
    if (created.error || !created.data.user) {
      // Race: the auth user exists but has no live profile row (e.g. soft-deleted). Resolve by email.
      const { data: byEmail } = await supabase.from("profiles").select("id").eq("email", email).maybeSingle();
      if (!byEmail) { log("[listing-checkout] account creation failed - skipping", { error: created.error?.message }); return; }
      ownerId = byEmail.id;
    } else {
      ownerId = created.data.user.id;
    }
    // handle_new_user inserts the profile row; make sure the listing shape is on it.
    const { error: profErr } = await supabase.from("profiles").upsert({
      id: ownerId, email, full_name: app.contact_name ?? app.business_name, phone: app.contact_phone ?? null,
      member_type: "listing", company: app.business_name,
    }, { onConflict: "id" });
    if (profErr) log("[listing-checkout] profile stamp failed (non-blocking)", { error: profErr.message });
    log("[listing-checkout] listing account created", { ownerId });
  }

  // ── category: match by hub + label (ilike), else create ──
  const label = (app.category_text ?? "").trim() || "Uncategorized";
  let categoryId: string | null = null;
  const { data: catMatch } = await supabase.from("network_categories").select("id").eq("hub", app.hub).ilike("label", label).limit(1).maybeSingle();
  if (catMatch) categoryId = catMatch.id;
  else {
    const catSlug = slugify(label);
    const { data: catIns, error: catErr } = await supabase.from("network_categories").insert({ hub: app.hub, slug: catSlug, label, is_active: true, sort_order: 100 }).select("id").single();
    if (catIns) categoryId = catIns.id;
    else {
      const { data: catBySlug } = await supabase.from("network_categories").select("id").eq("hub", app.hub).eq("slug", catSlug).maybeSingle();
      categoryId = catBySlug?.id ?? null;
      if (!categoryId) { log("[listing-checkout] category create failed - skipping", { error: catErr?.message }); return; }
    }
  }

  // ── listing slug: unique ──
  const base = slugify(app.business_name);
  let slug = base;
  for (let i = 2; i < 50; i++) {
    const { data: taken } = await supabase.from("network_listings").select("id").eq("slug", slug).maybeSingle();
    if (!taken) break;
    slug = `${base}-${i}`;
  }

  const rateLockedUntil = new Date(); rateLockedUntil.setMonth(rateLockedUntil.getMonth() + 12);
  const { data: listing, error: listErr } = await supabase.from("network_listings").insert({
    kind: "spotlight",
    hub: app.hub,
    category_id: categoryId,
    owner_profile_id: ownerId,
    company_name: app.business_name,
    slug,
    website_url: app.website_url ? (/^https?:\/\//i.test(app.website_url) ? app.website_url : `https://${app.website_url}`) : null,
    instagram_url: app.instagram ? (app.instagram.startsWith("http") ? app.instagram : `https://instagram.com/${app.instagram.replace(/^@/, "")}`) : null,
    phone: app.contact_phone ?? null,
    status: "draft",
    stripe_customer_id: stripeCustomerId,
    stripe_subscription_id: subscriptionId,
    billing_status: "active",
    rate_cents: 15000,
    rate_locked_until: rateLockedUntil.toISOString(),
  }).select("id, slug").single();
  if (listErr || !listing) {
    // Unique violation on stripe_subscription_id-less duplicate slug or concurrent replay: treat as handled.
    log("[listing-checkout] listing insert failed", { error: listErr?.message });
    return;
  }

  const { error: stampErr } = await supabase.from("network_listing_applications").update({ status: "approved", converted_listing_id: listing.id }).eq("id", app.id);
  if (stampErr) log("[listing-checkout] application stamp failed (non-blocking)", { error: stampErr.message });

  // ── welcome email (Wave H5: carries a real set-password / sign-in link) ──
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const siteUrl = (Deno.env.get("SITE_URL") ?? "https://704collective.com").replace(/\/$/, "");
    const first = (app.contact_name ?? "").trim().split(/\s+/)[0] || "there";
    // New listing account → service-role recovery token delivered through our own
    // /auth/callback (server-side verifyOtp, sets cookies, lands on /reset-password).
    // The browser client runs PKCE, so GoTrue's implicit-flow action_link cannot be
    // consumed client-side; the token_hash route is the one the app already trusts.
    // Existing member (attached) → they already sign in; point them at their portal.
    let accessLines: string[];
    if (ownerMode === "created") {
      const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: `${siteUrl}/auth/callback` } });
      const hashed = link?.properties?.hashed_token;
      if (linkErr || !hashed) {
        log("[listing-checkout] invite link failed (non-blocking)", { error: linkErr?.message });
        accessLines = [`Your listing account is ready at ${siteUrl}/listing-account. Use "Forgot password" with this email address to set your password.`];
      } else {
        const inviteUrl = `${siteUrl}/auth/callback?token_hash=${encodeURIComponent(hashed)}&type=recovery`;
        accessLines = [`Set your password and sign in to your listing account: ${inviteUrl}`, "", "The link is single-use. From your listing account you can edit your listing, see every intro 704 sends you, and manage billing."];
      }
    } else {
      accessLines = [`Your listing is attached to your existing 704 account. Sign in at ${siteUrl}/dashboard/leads to see the intros it brings in.`];
    }
    const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify({
        to: email, template: "admin-custom", skipCc: true,
        data: {
          recipientName: first,
          subject: "You're in — your listing is in draft",
          bodyText: [
            `${app.business_name} now holds a spotlight on ${HUB_NAMES[app.hub] ?? app.hub}. Your rate is $150/month, locked until ${rateLockedUntil.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.`,
            "", "Your listing is created in draft. We'll finish the copy and photos with you, then flip it live.",
            "", ...accessLines,
          ].join("\n"),
        },
      }),
    });
    if (!res.ok) log("[listing-checkout] welcome email failed (non-blocking)", { status: res.status });
  } catch (e) { log("[listing-checkout] welcome email threw (non-blocking)", { error: String(e) }); }

  log("[listing-checkout] done", { applicationId: app.id, listingId: listing.id, slug: listing.slug, ownerId, ownerMode, event: event.id });
}

/**
 * Additive new-schema sync. Upserts the member's row in the `people` table
 * and ensures they hold one active lifetime `member` credential.
 * Best-effort: callers wrap this in try/catch. A failure here must NOT
 * break the existing profiles-based activation that already succeeded.
 */
async function syncPersonAndCredential(
  supabase: ReturnType<typeof createClient>,
  args: {
    userId: string;
    email: string;
    fullName: string | null;
    phone: string | null;
    stripeCustomerId: string | null;
    memberStatus: string;        // e.g. "active"
    smsConsent: boolean;
    smsConsentAt: string | null;
  }
) {
  // 1. Who is this? The shared resolver decides, so the heaviest writer in the
  // system agrees with every door about identity. auth_user_id first, the legacy
  // metadata.profile_id sticky note second, email third with adoption on the
  // spot, mint last.
  //
  // The profile read is widened to email/full_name/phone because this site can
  // mint and people.email is NOT NULL, and to member_type so a business member is
  // never minted with a social tier. subscription_status is forced to active on
  // purpose: this function only runs on the heels of an activation, and a profile
  // read that lands early must not mint the new member as a guest.
  const { data: profileRow } = await supabase
    .from("profiles")
    .select("id, email, full_name, phone, member_type, subscription_status, membership_override")
    .eq("id", args.userId)
    .maybeSingle();

  const { personId, via } = await resolvePerson(supabase, {
    authUserId: args.userId,
    email: args.email,
    profile: {
      id: args.userId,
      email: (profileRow?.email as string | null) ?? args.email,
      full_name: (profileRow?.full_name as string | null) ?? args.fullName,
      phone: (profileRow?.phone as string | null) ?? args.phone,
      member_type: (profileRow?.member_type as string | null) ?? null,
      subscription_status: "active",
    },
    nameHint: args.fullName ?? undefined,
    phoneHint: args.phone ?? undefined,
    source: "stripe_webhook",
    mint: true,
  });

  if (!personId) {
    log("syncPersonAndCredential: person resolution failed", { userId: args.userId });
    return;
  }
  log("syncPersonAndCredential: person resolved", { personId, via });

  // 2. The member fields this webhook owns, stamped exactly as before: the
  // member role merged and never clobbered, status and stripe_customer_id every
  // time, phone and SMS consent only when this checkout carried them. joined_at
  // stays a mint-only stamp, as it was when this function did its own insert.
  const { data: existing } = await supabase
    .from("people")
    .select("roles")
    .eq("id", personId)
    .single();
  const roles: string[] = existing?.roles ?? [];
  if (!roles.includes("member")) roles.push("member");

  const { error: stampErr } = await supabase
    .from("people")
    .update({
      roles,
      member_status: args.memberStatus,
      stripe_customer_id: args.stripeCustomerId,
      ...(args.phone ? { phone: args.phone } : {}),
      ...(args.smsConsent ? { sms_consent: true, sms_consent_at: args.smsConsentAt } : {}),
      ...(via === "minted" ? { joined_at: new Date().toISOString() } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", personId);
  if (stampErr) {
    log("syncPersonAndCredential: member field stamp failed", { personId, error: stampErr.message });
  } else {
    log("syncPersonAndCredential: member fields stamped", { personId, minted: via === "minted" });
  }

  // 4. Ensure one active lifetime member credential (event_id NULL).
  const { data: existingCred } = await supabase
    .from("attendance_credentials")
    .select("id")
    .eq("person_id", personId)
    .eq("credential_type", "member")
    .eq("status", "active")
    .is("event_id", null)
    .maybeSingle();

  if (existingCred) {
    log("syncPersonAndCredential: member credential already exists", { personId });
    return;
  }

  const tokenBytes = new Uint8Array(8);
  crypto.getRandomValues(tokenBytes);
  const token =
    "C-" +
    Array.from(tokenBytes).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 10).toUpperCase();

  const { error: credErr } = await supabase
    .from("attendance_credentials")
    .insert({
      token,
      person_id: personId,
      event_id: null,
      credential_type: "member",
      status: "active",
      // Deprecated leftover on attendance_credentials. Issuance is wallet_pass_issues.
      wallet_status: "not_issued",
      metadata: { source: "stripe_webhook" },
    });

  if (credErr) {
    // 23505 = unique violation on one_active_member_credential_per_person.
    // Means a credential was created concurrently - that is fine, not an error.
    if ((credErr as { code?: string }).code === "23505") {
      log("syncPersonAndCredential: member credential already present (unique guard)", { personId });
    } else {
      log("syncPersonAndCredential: credential insert failed", { error: credErr.message });
    }
    return;
  }
  log("syncPersonAndCredential: issued member credential", { personId, token });
}

/**
 * Remove every hub seat a person holds. Called when their membership ends so
 * hub_members stays truthful (RLS `is_hub_member`, hub notification fan-out and
 * member counts all key on the seat row). Throws on failure so the caller's
 * event handling fails and is retried rather than leaving a ghost seat behind.
 */
async function removeHubSeats(
  supabase: ReturnType<typeof createClient>,
  profileId: string,
  source: string
) {
  const { data: removed, error } = await supabase
    .from("hub_members")
    .delete()
    .eq("user_id", profileId)
    .select("hub_id");
  if (error) {
    throw new Error(`hub seat cascade failed (${source}): ${error.message}`);
  }
  log("Hub seats removed", { userId: profileId, count: removed?.length ?? 0, source });
}

/**
 * Additive: void a cancelled member's active credentials in the new schema.
 * Best-effort - callers wrap in try/catch. A failure here must NOT break
 * the existing profiles-based cancellation that already succeeded.
 * Voids ALL active credentials for the person (the lifetime member pass and
 * any active future RSVPs). Past credentials are status='used' and untouched.
 *
 * Person resolution: the profile the deleted event already resolved
 * (auth_user_id, then email - the same resolver every member function uses)
 * comes first; people.stripe_customer_id is only the fallback for a customer
 * with no live profile. Each member_rsvp goes through the shared credential
 * cascade (business +1 guest voided via metadata.member_credential_id,
 * waitlist seat released). Future-dated RSVPs that were removed are emailed to
 * the member in one message; the member-pass void itself stays silent.
 */
async function voidPersonCredentials(
  supabase: ReturnType<typeof createClient>,
  stripeCustomerId: string,
  profile: { id: string; email?: string | null; full_name?: string | null; member_type?: string | null } | null = null,
) {
  let personId: string | null = null;
  if (profile?.id) {
    try {
      const resolved = await resolvePerson(supabase, {
        authUserId: profile.id,
        email: profile.email ?? undefined,
        profile,
        source: "stripe_webhook_void",
        mint: false,
      });
      personId = resolved.personId;
      if (personId) log("voidPersonCredentials: person resolved via profile", { personId, via: resolved.via });
    } catch (e) {
      log("voidPersonCredentials: profile resolver threw, falling back to stripe_customer_id", { error: String(e) });
    }
  }
  if (!personId) {
    // Fallback: the person by their stripe_customer_id on the people row.
    const { data: person, error: personErr } = await supabase
      .from("people")
      .select("id")
      .eq("stripe_customer_id", stripeCustomerId)
      .maybeSingle();
    if (personErr) {
      log("voidPersonCredentials: person lookup failed", { error: personErr.message });
      return;
    }
    if (!person) {
      log("voidPersonCredentials: no person matched profile or stripe_customer_id - nothing to void", { stripeCustomerId });
      return;
    }
    personId = person.id;
  }

  let voidedTotal = 0;
  let voidedRsvps: VoidedRsvp[] = [];
  try {
    const res = await voidAllCredentialsForPerson(supabase, cascadeEnvFromDeno(), { personId, source: "subscription.deleted" });
    voidedTotal = res.total;
    voidedRsvps = res.rsvps;
  } catch (voidErr) {
    log("voidPersonCredentials: void update failed", { error: voidErr instanceof Error ? voidErr.message : String(voidErr), personId });
    return;
  }

  // Mark the person canceled in the new schema too.
  await supabase
    .from("people")
    .update({
      member_status: "canceled",
      canceled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", personId);

  log("voidPersonCredentials: voided credentials", {
    personId,
    count: voidedTotal,
    rsvps: voidedRsvps.length,
  });

  // Future-dated RSVPs removed at period end -> one email listing them.
  // The member pass void stays silent. Non-fatal.
  const removedFuture = futureOnly(voidedRsvps);
  if (removedFuture.length > 0 && profile?.email) {
    await sendMembershipCancelledEmail(cascadeEnvFromDeno(), {
      to: profile.email,
      name: profile.full_name ?? null,
      isBusiness: profile.member_type === "business",
      mode: "ended",
      endsAt: null,
      removedRsvps: removedFuture,
    });
  }

  // Apple Wallet push: tell the member's installed pass to refresh so it
  // visibly flips to "Membership Inactive". Best-effort - a push failure
  // must never affect the cancellation. The pass serialNumber is the
  // profiles.id; use the resolved profile, else look it up by stripe_customer_id.
  try {
    const profileForPush = profile?.id
      ? { id: profile.id }
      : (await supabase
          .from("profiles")
          .select("id")
          .eq("stripe_customer_id", stripeCustomerId)
          .maybeSingle()).data;
    if (profileForPush?.id) {
      const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
      const serviceKey = Deno.env.get("WALLET_PUSH_SECRET") ?? "";
      fetch(`${supabaseUrl}/functions/v1/send-apple-wallet-push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ serialNumber: profileForPush.id }),
      }).catch((e: unknown) =>
        log("send-apple-wallet-push dispatch failed (non-blocking)", { error: String(e) }),
      );
      // Google Wallet update: PATCH the member's genericObject to
      // "Membership Inactive". Google propagates to all devices. Best-effort.
      fetch(`${supabaseUrl}/functions/v1/update-google-wallet-pass`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ serialNumber: profileForPush.id }),
      }).catch((e: unknown) =>
        log("update-google-wallet-pass dispatch failed (non-blocking)", { error: String(e) }),
      );
      log("Apple Wallet push dispatched", { serialNumber: profileForPush.id });
    } else {
      log("voidPersonCredentials: no profile for stripe_customer_id, skipping wallet push", { stripeCustomerId });
    }
  } catch (pushErr) {
    log("voidPersonCredentials: wallet push block threw (non-blocking)", {
      error: pushErr instanceof Error ? pushErr.message : String(pushErr),
    });
  }
}

// Membership guard.
// One Stripe customer can briefly hold two membership subscriptions (an old
// social plan and a new business plan). The four handlers below find the
// member by customer, so without this guard an event for the plan that is not
// the member's membership would rewrite or tear down the member.
//
// "Membership subscription" = any subscription on the customer that is not a
// listing subscription (the existing product-aware wall in stripeProducts.ts).
// "Live" = active, trialing or past_due.

const LIVE_MEMBERSHIP_STATUSES = ["active", "trialing", "past_due"];
const MEMBERSHIP_LOOKUP_TIMEOUT_MS = 8000;
const IGNORED_EVENT_ACTIVITY_TYPE = "stripe_event_ignored";
const NOT_LIVE_EVENT_DETAIL =
  "this subscription is not live and the customer has another live membership subscription, so member state was not changed.";

/**
 * Ask Stripe for every live membership subscription on a customer. Throws when
 * Stripe cannot answer (error or timeout): the caller must let that throw reach
 * the main handler, which rolls back the processed marker and returns 500 so
 * Stripe retries. Never guess, never fall through to a destructive write.
 */
async function listLiveMembershipSubscriptions(
  stripe: Stripe,
  stripeCustomerId: string,
  source: string,
): Promise<Stripe.Subscription[]> {
  const live: Stripe.Subscription[] = [];
  try {
    let startingAfter: string | undefined;
    for (;;) {
      // No status filter: Stripe returns every subscription that is not canceled.
      const page = await stripe.subscriptions.list(
        {
          customer: stripeCustomerId,
          limit: 100,
          ...(startingAfter ? { starting_after: startingAfter } : {}),
        },
        { timeout: MEMBERSHIP_LOOKUP_TIMEOUT_MS, maxNetworkRetries: 1 },
      );
      for (const sub of page.data) {
        if (isListingSubscription(sub)) continue;
        if (!LIVE_MEMBERSHIP_STATUSES.includes(sub.status)) continue;
        live.push(sub);
      }
      if (!page.has_more || page.data.length === 0) break;
      startingAfter = page.data[page.data.length - 1].id;
    }
  } catch (lookupErr) {
    const msg = lookupErr instanceof Error ? lookupErr.message : String(lookupErr);
    log("Membership lookup failed, event will be retried", { stripeCustomerId, source, error: msg });
    throw new Error(`membership lookup failed (${source}): ${msg}`);
  }
  return live;
}

/**
 * The member's governing membership among the live ones: the subscription
 * profiles.subscription_id names when that one is live, otherwise the
 * newest-created live membership. Null when nothing is live.
 */
function governingMembershipId(
  live: Stripe.Subscription[],
  pointer: string | null | undefined,
): string | null {
  if (live.length === 0) return null;
  if (pointer && live.some((sub) => sub.id === pointer)) return pointer;
  return [...live].sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0].id;
}

/**
 * Journal an event the guard ignored: one contact_activity row (admin-only
 * table) plus one log line. Best-effort and deduped by Stripe event id, so a
 * retried event never writes a second row and a journal failure never fails
 * the event.
 */
async function journalIgnoredEvent(
  supabase: ReturnType<typeof createClient>,
  entry: {
    event: Stripe.Event;
    reason: "other_live_membership" | "not_governing_membership" | "event_subscription_not_live";
    detail: string;
    stripeCustomerId: string;
    profileId: string | null;
    pointerBefore: string | null;
    eventSubscriptionId: string | null;
    keptSubscriptionId: string | null;
    liveSubscriptionIds: string[];
  },
) {
  const metadata = {
    guard: "membership_guard",
    stripe_event_id: entry.event.id,
    event_type: entry.event.type,
    reason: entry.reason,
    stripe_customer_id: entry.stripeCustomerId,
    event_subscription_id: entry.eventSubscriptionId,
    kept_subscription_id: entry.keptSubscriptionId,
    live_membership_subscription_ids: entry.liveSubscriptionIds,
    profile_pointer_before: entry.pointerBefore,
  };
  log("Event ignored by membership guard", { ...metadata, profileId: entry.profileId });
  try {
    const { data: existing } = await supabase
      .from("contact_activity")
      .select("id")
      .eq("activity_type", IGNORED_EVENT_ACTIVITY_TYPE)
      .eq("metadata->>stripe_event_id", entry.event.id)
      .limit(1);
    if (existing && existing.length > 0) return;
    const { error } = await supabase.from("contact_activity").insert({
      profile_id: entry.profileId,
      activity_type: IGNORED_EVENT_ACTIVITY_TYPE,
      title: "Stripe event ignored",
      description: `${entry.event.type} on ${entry.eventSubscriptionId ?? "no subscription"}: ${entry.detail} Membership kept: ${entry.keptSubscriptionId ?? "none"}.`,
      metadata,
    });
    if (error) log("Ignored-event journal insert failed (non-blocking)", { error: error.message });
  } catch (journalErr) {
    log("Ignored-event journal threw (non-blocking)", {
      error: journalErr instanceof Error ? journalErr.message : String(journalErr),
    });
  }
}

/**
 * Gate for subscription.updated, invoice.payment_succeeded and
 * invoice.payment_failed. Returns true when the event must NOT change member
 * state: either the customer holds more than one live membership subscription
 * and the event's subscription is not the governing one, or the customer holds
 * exactly one live membership and the event's subscription is a different one
 * that is itself not live. With no live membership, or when the event is for
 * the one live membership, it returns false and the handler behaves exactly as
 * before. Throws when Stripe cannot answer (see listLiveMembershipSubscriptions).
 */
async function isNonGoverningMembershipEvent(
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>,
  event: Stripe.Event,
  profile: { id: string; subscription_id?: string | null },
  stripeCustomerId: string,
  eventSubscriptionId: string | null,
): Promise<boolean> {
  const live = await listLiveMembershipSubscriptions(stripe, stripeCustomerId, event.type);
  if (live.length === 0) return false;
  if (live.length === 1) {
    // The event is for the one live membership, or carries no subscription:
    // unchanged behavior.
    if (!eventSubscriptionId || live[0].id === eventSubscriptionId) return false;
    // The event's subscription is itself not live (for example a new business
    // subscription left incomplete by a declined first charge) while the
    // customer holds a live membership other than it. That membership must not
    // be touched by this event.
    await journalIgnoredEvent(supabase, {
      event,
      reason: "event_subscription_not_live",
      detail: NOT_LIVE_EVENT_DETAIL,
      stripeCustomerId,
      profileId: profile.id,
      pointerBefore: profile.subscription_id ?? null,
      eventSubscriptionId,
      keptSubscriptionId: live[0].id,
      liveSubscriptionIds: [live[0].id],
    });
    return true;
  }
  const governingId = governingMembershipId(live, profile.subscription_id);
  if (eventSubscriptionId && eventSubscriptionId === governingId) return false;
  await journalIgnoredEvent(supabase, {
    event,
    reason: "not_governing_membership",
    detail: "the customer has more than one live membership subscription and this one is not the governing membership, so member state was not changed.",
    stripeCustomerId,
    profileId: profile.id,
    pointerBefore: profile.subscription_id ?? null,
    eventSubscriptionId,
    keptSubscriptionId: governingId,
    liveSubscriptionIds: live.map((sub) => sub.id),
  });
  return true;
}

/**
 * customer.subscription.updated with a status the handler does not map
 * (incomplete, incomplete_expired, paused) never changes member state, with or
 * without the guard. When the customer also holds a live membership other than
 * the event's subscription, leave a journal row so the skipped event is
 * explained. Journal only and best-effort: nothing after it can write, so a
 * failed lookup here is logged and never fails the event.
 */
async function journalNotLiveSubscriptionUpdate(
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>,
  event: Stripe.Event,
  stripeCustomerId: string,
  eventSubscriptionId: string,
) {
  try {
    const profile = await findProfileByCustomerId(supabase, stripeCustomerId);
    if (!profile) return;
    const live = await listLiveMembershipSubscriptions(
      stripe,
      stripeCustomerId,
      `${event.type}, journal only, this event is not retried`,
    );
    const otherLive = live.filter((sub) => sub.id !== eventSubscriptionId);
    if (otherLive.length === 0) return;
    await journalIgnoredEvent(supabase, {
      event,
      reason: "event_subscription_not_live",
      detail: NOT_LIVE_EVENT_DETAIL,
      stripeCustomerId,
      profileId: profile.id,
      pointerBefore: profile.subscription_id ?? null,
      eventSubscriptionId,
      keptSubscriptionId: governingMembershipId(otherLive, profile.subscription_id),
      liveSubscriptionIds: otherLive.map((sub) => sub.id),
    });
  } catch (journalErr) {
    log("Not-live update journal skipped (non-blocking)", {
      error: journalErr instanceof Error ? journalErr.message : String(journalErr),
    });
  }
}

// ── event handlers ───────────────────────────────────────────────────────

async function handleCheckoutCompleted(
  event: Stripe.Event,
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>
) {
  const session = event.data.object as Stripe.Checkout.Session;

  const customerEmail =
    session.customer_details?.email ||
    (typeof session.customer === "object" ? (session.customer as Stripe.Customer)?.email : null);

  if (!customerEmail) {
    log("No customer email in checkout session, skipping");
    return;
  }

  const stripeCustomerId =
    typeof session.customer === "string"
      ? session.customer
      : (session.customer as Stripe.Customer)?.id || null;

  const subscriptionId =
    typeof session.subscription === "string"
      ? session.subscription
      : (session.subscription as Stripe.Subscription)?.id || null;

  const customerName = session.customer_details?.name || "";
  const customerPhone = session.customer_details?.phone || null;

  // ── SMS consent (A2P 10DLC): captured at /join checkout time and forwarded
  // through Stripe Checkout Session metadata. Stripe metadata values are
  // strings; "true"/"false" come back exactly as we sent them.
  const smsConsentFromMeta = session.metadata?.sms_consent === "true";
  const smsConsentAtFromMeta = session.metadata?.sms_consent_at || null;
  const smsConsentUserAgentFromMeta = session.metadata?.sms_consent_user_agent || null;
  const consentFields: Record<string, unknown> = {
    sms_consent: smsConsentFromMeta,
    sms_consent_at: smsConsentFromMeta
      ? (smsConsentAtFromMeta || new Date().toISOString())
      : null,
    // user_agent is best-effort: Stripe metadata caps each value at 500 chars,
    // and most browser UA strings exceed that — so this is typically null and
    // the audit-grade UA is recorded on the contacts row at capture-prospect time.
    sms_consent_user_agent:
      smsConsentFromMeta && smsConsentUserAgentFromMeta
        ? smsConsentUserAgentFromMeta
        : null,
  };

  // ── Phase A: Product Identification ──────────────────────────────────

  const socialProductId = Deno.env.get("STRIPE_SOCIAL_PRODUCT_ID");
  if (!socialProductId) {
    log("WARNING: STRIPE_SOCIAL_PRODUCT_ID not set - skipping onboarding pipeline (fail-safe)");
  }

  let isSocialMembership = false;
  let lineItemName = "Checkout purchase";
  let checkoutProductId: string | null = null;

  try {
    const lineItems = await stripe.checkout.sessions.listLineItems(session.id, {
      expand: ["data.price.product"],
    });

    const firstItem = lineItems.data?.[0];
    if (firstItem) {
      lineItemName = firstItem.description || lineItemName;
      const product = firstItem.price?.product;
      const productId = typeof product === "string" ? product : (product as Stripe.Product)?.id;
      checkoutProductId = productId ?? null;

      if (socialProductId && productId === socialProductId) {
        isSocialMembership = true;
      }

      log("Product identified", { productId, isSocialMembership, lineItemName });
    } else {
      log("WARNING: No line items found on session", { sessionId: session.id });
    }
  } catch (lineItemErr) {
    const msg = lineItemErr instanceof Error ? lineItemErr.message : String(lineItemErr);
    log("WARNING: Failed to retrieve line items (fail-safe, skipping onboarding)", { error: msg });
  }

  // ── Wave H4 wall: listing product -> listing checkout, nothing below runs ──
  // Same routing rule as H2 (isListingProduct is false whenever the env is
  // unset or the product is anything else), so the Social branch is untouched.
  // The payments row for this purchase arrives via the invoice.payment_succeeded
  // listing path (payment_type='listing'); it is deliberately NOT inserted here.
  if (isListingProduct(checkoutProductId)) {
    await handleListingCheckout(event, session, supabase);
    return;
  }

  // ── Phase B: Conditional Routing ─────────────────────────────────────

  let userId: string | null = null;
  let memberAction: "new" | "reactivated" | "existing_active" | "skipped" = "skipped";

  if (isSocialMembership) {
    log("Social Membership checkout - running onboarding pipeline", { email: customerEmail });

    // Check for existing profile (including soft-deleted)
    const { data: allProfiles } = await supabase
      .from("profiles")
      .select("*")
      .eq("email", customerEmail.toLowerCase());

    const activeProfile = allProfiles?.find((p: any) => !p.deleted_at);
    const softDeletedProfile = allProfiles?.find((p: any) => p.deleted_at);

    if (activeProfile) {
      userId = activeProfile.id;

      // Distinguish genuine existing paying member from a shell profile
      // created by the auth signup trigger that is now being activated
      // by first payment. Without this check, the signup trigger's shell
      // profile causes ALL new paying members to be misclassified as
      // "existing_active" and skip the welcome onboarding.
      const wasAlreadyPaying =
        activeProfile.subscription_status === "active" ||
        activeProfile.subscription_status === "trialing";

      memberAction = wasAlreadyPaying ? "existing_active" : "new";

      log(
        wasAlreadyPaying
          ? "Updating existing active profile"
          : "Activating shell profile for new paying member",
        { userId, previousStatus: activeProfile.subscription_status }
      );

      const mt = activeProfile.member_type as string | null | undefined;
      const updates: Record<string, unknown> = {
        subscription_status: "active",
        stripe_customer_id: stripeCustomerId,
        subscription_id: subscriptionId,
        cancel_at_period_end: false,
        ...(customerPhone ? { phone: customerPhone } : {}),
        ...consentFields,
      };
      // Social checkout: ensure member_type social when not business/partner
      if (
        mt !== "business" &&
        mt !== "partner" &&
        (!mt || mt === "social_non_member" || mt === "non_member" || mt === "social")
      ) {
        updates.member_type = "social";
      }
      if (!activeProfile.member_since) {
        updates.member_since = new Date().toISOString();
      }
      if (!activeProfile.first_payment_at) {
        updates.first_payment_at = new Date().toISOString();
      }

      await supabase.from("profiles").update(updates).eq("id", userId);

      // If this is effectively a new member (shell profile being activated
      // by first payment), run the same onboarding steps that the brand-new
      // branch runs — user_roles upsert and welcome feed post.
      if (!wasAlreadyPaying) {
        await supabase.from("user_roles").upsert(
          { user_id: userId!, role: "member" },
          { onConflict: "user_id,role" }
        );
        try {
          await insertNewSocialMemberWelcomePost(supabase, userId!, customerName);
        } catch (postErr) {
          log("Welcome post insert failed (non-fatal)", { error: String(postErr) });
        }
      }
    } else if (softDeletedProfile) {
      // ── reactivate soft-deleted member ──
      userId = softDeletedProfile.id;
      memberAction = "reactivated";
      log("Reactivating soft-deleted profile", { userId });

      await supabase
        .from("profiles")
        .update({
          deleted_at: null,
          subscription_status: "active",
          stripe_customer_id: stripeCustomerId,
          subscription_id: subscriptionId,
          member_since: new Date().toISOString(),
          cancel_at_period_end: false,
          ...(customerPhone ? { phone: customerPhone } : {}),
          ...consentFields,
        })
        .eq("id", userId);

      const { error: unbanErr } = await supabase.auth.admin.updateUserById(
        userId,
        { ban_duration: "none" }
      );
      if (unbanErr) log("Failed to unban user (non-blocking)", { error: unbanErr.message });
      else log("User unbanned successfully");
    } else {
      // ── brand-new member ──
      memberAction = "new";
      log("Creating new member account", { email: customerEmail });

      const tempPassword = crypto.randomUUID() + "Aa1!";
      let createResult = await supabase.auth.admin.createUser({
        email: customerEmail,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { full_name: customerName },
      });

      if (createResult.error) {
        if (createResult.error.message?.includes("already been registered")) {
          log("Auth user already exists, looking up by email (O(1))");
          const { data: existingProfile } = await supabase
            .from("profiles")
            .select("id")
            .eq("email", customerEmail.toLowerCase())
            .is("deleted_at", null)
            .maybeSingle();

          if (existingProfile) {
            userId = existingProfile.id;
          } else {
            const { data: userData, error: lookupErr } = await supabase.auth.admin.getUserByEmail(customerEmail);
            if (lookupErr || !userData?.user) throw new Error("User registered but not found in auth or profiles");
            userId = userData.user.id;
            log("Resolved via getUserByEmail fallback", { userId });
          }
        } else {
          throw new Error(`Failed to create user: ${createResult.error.message}`);
        }
      } else {
        userId = createResult.data.user.id;
      }

      log("New auth user", { userId });

      const { error: profileErr } = await supabase.from("profiles").upsert(
        {
          id: userId!,
          email: customerEmail,
          full_name: customerName,
          member_type: "social",
          subscription_status: "active",
          subscription_id: subscriptionId,
          stripe_customer_id: stripeCustomerId,
          member_since: new Date().toISOString(),
          ...(customerPhone ? { phone: customerPhone } : {}),
          ...consentFields,
        },
        { onConflict: "id" }
      );

      if (profileErr) {
        log("Profile upsert error, trying update", { error: profileErr.message });
        await supabase
          .from("profiles")
          .update({
            member_type: "social",
            subscription_status: "active",
            subscription_id: subscriptionId,
            stripe_customer_id: stripeCustomerId,
            member_since: new Date().toISOString(),
            full_name: customerName,
            ...consentFields,
          })
          .eq("id", userId!);
      }

      await supabase
        .from("user_roles")
        .upsert({ user_id: userId!, role: "member" }, { onConflict: "user_id,role" });

      await insertNewSocialMemberWelcomePost(supabase, userId!, customerName);

      const { error: resetErr } = await supabase.auth.admin.generateLink({
        type: "recovery",
        email: customerEmail,
      });
      if (resetErr) log("Password reset link error (non-blocking)", { error: resetErr.message });
      else log("Password recovery link generated");
    }

    // ── Ambassador referral tracking ──
    // Runs after the profile is created/updated and before the welcome email.
    // Best-effort: any failure here is logged but does not block the rest of
    // the checkout pipeline (the member should still get their welcome email
    // even if referral attribution silently fails — admins can backfill later).
    console.log("[AMB-DIAG] Entering ambassador attribution", {
      sessionId: session.id,
      metadataPresent: !!session.metadata,
      metadataKeys: session.metadata ? Object.keys(session.metadata) : [],
      ambassadorIdFromMeta: session.metadata?.ambassador_id || null,
      referralCodeFromMeta: session.metadata?.referral_code || null,
      ambassadorTierFromMeta: session.metadata?.ambassador_tier || null,
      userId: userId,
      customerEmail,
    });
    const ambassadorIdFromMeta = session.metadata?.ambassador_id || null;
    const referralCodeFromMeta = session.metadata?.referral_code || null;
    const ambassadorTierFromMeta = session.metadata?.ambassador_tier || "social";

    if (ambassadorIdFromMeta && userId) {
      try {
        // Re-validate ambassador (defense in depth — metadata could be stale
        console.log("[AMB-DIAG] Inside if block, querying ambassadors table");
        // by the time the webhook fires).
        const { data: amb } = await supabase
          .from("ambassadors")
          .select("id, email, social_reward_cents, business_reward_cents, is_active")
          .eq("id", ambassadorIdFromMeta)
          .eq("is_active", true)
          .maybeSingle();

        if (!amb) {
          log("Ambassador not found or inactive on referral creation", { ambassadorIdFromMeta });
          console.log("[AMB-DIAG] Ambassador NOT found by id+is_active query", {
            ambassadorIdFromMeta,
          });
        } else {
          const ambRow = amb as {
            id: string;
            email: string | null;
            social_reward_cents: number;
            business_reward_cents: number;
          };
          console.log("[AMB-DIAG] Ambassador found:", {
            ambId: ambRow.id,
            ambEmail: ambRow.email,
          });

          const payoutsOn = await businessReferralPayoutsEnabled(supabase);
          const businessPayoutOff = ambassadorTierFromMeta === "business" && !payoutsOn;
          const rewardCents = businessPayoutOff
            ? 0
            : ambassadorTierFromMeta === "business"
            ? ambRow.business_reward_cents
            : ambRow.social_reward_cents;

          // Anti-abuse signals — light-weight checks that admins can review
          // before approving the referral.
          const flags: Record<string, boolean> = {};
          // Stripe Checkout sessions don't expose the cardholder fingerprint
          // directly; we'd need to inflate the payment_intent.charges to get
          // it. Defer card-level fraud checks to admin review for now.
          const paymentMethodFingerprint: string | null = null;

          const hasFlags = Object.keys(flags).length > 0;
          const initialStatus = hasFlags ? "flagged_self_refer" : "signed_up";

          console.log("[AMB-DIAG] About to INSERT ambassador_referrals row", {
            ambassador_id: ambRow.id,
            referred_user_id: userId,
            referred_email: customerEmail,
            tier: ambassadorTierFromMeta,
            status: initialStatus,
            reward_cents: rewardCents,
          });
          const { data: refRow, error: refErr } = await supabase
            .from("ambassador_referrals")
            .insert({
              ambassador_id: ambRow.id,
              referred_profile_id: userId,
              referred_email: customerEmail,
              referred_full_name: customerName || null,
              tier: ambassadorTierFromMeta,
              reward_cents: rewardCents,
              status: initialStatus,
              payment_method_fingerprint: paymentMethodFingerprint,
              abuse_flags: flags,
              stripe_subscription_id: typeof session.subscription === "string" ? session.subscription : null,
              stripe_session_id: session.id,
              referred_at: new Date().toISOString(),
              payout_status: businessPayoutOff ? "disabled" : "pending",
            })
            .select("id")
            .single();

          if (refErr) {
            console.log("[AMB-DIAG] INSERT FAILED:", {
              error: refErr.message,
              code: (refErr as { code?: string }).code,
              details: (refErr as { details?: string }).details,
              hint: (refErr as { hint?: string }).hint,
            });
            log("Failed to insert ambassador referral", { error: refErr.message });
          } else if (refRow) {
            // Stamp the linkage + locked-in pricing flag on the profile so
            console.log("[AMB-DIAG] INSERT SUCCEEDED:", { referralId: refRow.id });
            // downstream admin tooling can see who referred whom.
            await supabase
              .from("profiles")
              .update({
                referred_by_ambassador_id: ambRow.id,
                ambassador_referral_id: refRow.id,
                is_locked_in_pricing: true,
              })
              .eq("id", userId);

            log("Ambassador referral created", {
              referral_id: refRow.id,
              status: initialStatus,
              ambassador_id: ambRow.id,
              code: referralCodeFromMeta,
            });

            // ── Fire ambassador emails (non-blocking) ──
            // 1. Notify the ambassador that a new member signed up via their code.
            // 2. Notify hello@ for admin oversight.
            try {
              const supabaseUrl2 = Deno.env.get("SUPABASE_URL") ?? "";
              const sendEmailUrl = `${supabaseUrl2}/functions/v1/send-email`;
              const authHeader2 = `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`;
              const productionUrl = "https://704collective.com";

              const { data: ambFull } = await supabase
                .from("ambassadors")
                .select("full_name, email, referral_code")
                .eq("id", ambRow.id)
                .single();

              if (ambFull) {
                const rewardDollarsStr = (rewardCents / 100).toFixed(2);

                // Email 1 — ambassador notification. Business-tier mail is
                // skipped while business_referral_payouts_enabled is false.
                if (!businessPayoutOff) {
                  fetch(sendEmailUrl, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: authHeader2 },
                    body: JSON.stringify({
                      to: ambFull.email,
                      template: "ambassador-referral-received",
                      skipCc: true,
                      data: {
                        ambassadorName: ambFull.full_name,
                        referredName: customerName || customerEmail,
                        tier: ambassadorTierFromMeta,
                        code: ambFull.referral_code,
                        rewardDollars: rewardDollarsStr,
                        status: initialStatus,
                        leaderboardUrl: `${productionUrl}/ambassadors/leaderboard`,
                      },
                    }),
                  }).catch((e: unknown) =>
                    log("ambassador-referral-received email failed", { error: String(e) })
                  );
                }

                // Email 2 — hello@ admin notification
                fetch(sendEmailUrl, {
                  method: "POST",
                  headers: { "Content-Type": "application/json", Authorization: authHeader2 },
                  body: JSON.stringify({
                    to: "hello@704collective.com",
                    template: "ambassador-admin-notification",
                    skipCc: true,
                    data: {
                      ambassadorName: ambFull.full_name,
                      code: ambFull.referral_code,
                      referredName: customerName || customerEmail,
                      referredEmail: customerEmail,
                      tier: ambassadorTierFromMeta,
                      rewardDollars: rewardDollarsStr,
                      status: initialStatus,
                      adminQueueUrl: `${productionUrl}/admin/ambassadors`,
                    },
                  }),
                }).catch((e: unknown) =>
                  log("ambassador-admin-notification email failed", { error: String(e) })
                );
              }
            } catch (emailErr) {
              log("Ambassador email dispatch failed (non-blocking)", { error: String(emailErr) });
            }
          }
        }
      } catch (refError) {
        const msg = refError instanceof Error ? refError.message : String(refError);
        console.log("[AMB-DIAG] EXCEPTION caught:", {
          error: msg,
          stack: refError instanceof Error ? refError.stack : null,
        });
        log("Ambassador referral processing failed (non-blocking)", { error: msg });
      }
    } else {
      console.log("[AMB-DIAG] Skipped if block - missing ambassadorIdFromMeta or userId", {
        hasAmbassadorId: !!ambassadorIdFromMeta,
        hasUserId: !!userId,
      });
    }

    // ── Welcome email (only for new or reactivated) ──
    // New members now set their password during signup on /join, so we always
    // send the regular welcome email — no recovery link generation needed.
    if (memberAction === "new" || memberAction === "reactivated") {
      try {
        const { data: profileForEmail } = await supabase
          .from("profiles")
          .select("calendar_token")
          .eq("id", userId!)
          .single();

        const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
        const calendarToken = profileForEmail?.calendar_token ?? "";
        const calendarUrl = `webcal://${supabaseUrl.replace("https://", "")}/functions/v1/calendar-feed?token=${calendarToken}`;

        const PRODUCTION_URL = "https://704collective.com";
        const sessionOrigin = session.metadata?.origin || PRODUCTION_URL;
        if (!session.metadata?.origin) {
          log("No origin in session metadata, using production URL fallback", { origin: sessionOrigin });
        }

        await fetch(`${supabaseUrl}/functions/v1/send-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
          body: JSON.stringify({ to: customerEmail, template: memberAction === "reactivated" ? "welcome-back" : "welcome-new", data: { name: customerName || "there", calendarUrl, origin: sessionOrigin } }),
        });

        log("Welcome email sent", { email: customerEmail, memberAction });
      } catch (emailErr) {
        const emailMsg = emailErr instanceof Error ? emailErr.message : String(emailErr);
        log("Welcome email failed (non-blocking)", { error: emailMsg });
      }
    } else {
      log("Skipping welcome email for existing active member", { userId });
    }
    // Additive: sync this member into the new people/attendance_credentials schema.
    // Best-effort - must not break the profiles-based activation above.
    if (userId) {
      try {
        await syncPersonAndCredential(supabase, {
          userId,
          email: customerEmail,
          fullName: customerName || null,
          phone: customerPhone,
          stripeCustomerId,
          memberStatus: "active",
          smsConsent: smsConsentFromMeta,
          smsConsentAt: consentFields.sms_consent_at as string | null,
        });
      } catch (syncErr) {
        log("syncPersonAndCredential threw (non-blocking)", {
          error: syncErr instanceof Error ? syncErr.message : String(syncErr),
        });
      }
    }
  } else {
    log("Non-social checkout - skipping onboarding pipeline", { lineItemName });
  }

  // ── Phase C: Payment Logging (always runs) ───────────────────────────

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent as Stripe.PaymentIntent)?.id || null;

  const paymentType = isSocialMembership
    ? "subscription"
    : session.mode === "subscription"
      ? "subscription"
      : "one_time";

  await insertPayment(supabase, {
    user_id: userId,
    stripe_payment_intent_id: paymentIntentId,
    stripe_customer_id: stripeCustomerId,
    stripe_event_id: event.id,
    amount: session.amount_total || 0,
    currency: session.currency || "usd",
    status: "succeeded",
    payment_type: paymentType,
    description: lineItemName,
    metadata: { session_id: session.id, member_action: memberAction },
  });

  log("checkout.session.completed processed", { memberAction, isSocialMembership });
}

async function handleInvoicePaymentSucceeded(
  event: Stripe.Event,
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>
) {
  const invoice = event.data.object as Stripe.Invoice;
  const stripeCustomerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : (invoice.customer as Stripe.Customer)?.id || null;

  if (!stripeCustomerId) {
    log("No customer ID on invoice, skipping");
    return;
  }

  // Wave H2 wall: listing product -> listing path, nothing below runs.
  if (isListingProduct(invoiceProductId(invoice))) {
    await handleListingInvoice(event, invoice, supabase, "succeeded");
    return;
  }

  // Skip the first invoice for a new subscription — checkout.session.completed already logged it
  const billingReason = (invoice as any).billing_reason;
  if (billingReason === "subscription_create") {
    log("Skipping payment insert for subscription_create invoice (already logged by checkout)", { stripeCustomerId });
  }

  const profile = await findProfileByCustomerId(supabase, stripeCustomerId);

  if (profile) {
    // Membership guard: with more than one live membership subscription on the
    // customer, only the governing one may change member state. A lookup
    // failure throws here, before any write, so Stripe retries the event.
    const memberStateIgnored = await isNonGoverningMembershipEvent(
      stripe,
      supabase,
      event,
      profile,
      stripeCustomerId,
      invoiceSubscriptionId(invoice),
    );

    if (!memberStateIgnored) {
      const periodEnd = invoice.lines?.data?.[0]?.period?.end;
      const updates: Record<string, unknown> = {
        subscription_status: "active",
        cancel_at_period_end: false,
      };
      if (periodEnd) {
        updates.subscription_ends_at = new Date(periodEnd * 1000).toISOString();
      }
      await supabase.from("profiles").update(updates).eq("id", profile.id);
      log("Profile updated to active", { userId: profile.id });

      // Sweep-aware: also update people.member_status to keep new-schema canonical in sync.
      // Best-effort - never block the profile update path. Identity is the shared
      // resolver's call, and mint:true means a renewal for a member who somehow has
      // no people row now creates one instead of logging a skip forever.
      try {
        const { personId, via } = await resolvePerson(supabase, {
          authUserId: profile.id,
          email: profile.email ?? undefined,
          profile,
          source: "stripe_webhook",
          mint: true,
        });
        if (personId) {
          await supabase
            .from("people")
            .update({ member_status: "active", updated_at: new Date().toISOString() })
            .eq("id", personId);
          log("People row synced to active", { personId, via, source: "invoice.payment_succeeded" });
        } else {
          log("No people row could be resolved for profile, skipping sync", { profileId: profile.id, source: "invoice.payment_succeeded" });
        }
      } catch (syncErr) {
        log("People sync failed (non-blocking)", { error: syncErr instanceof Error ? syncErr.message : String(syncErr), source: "invoice.payment_succeeded" });
      }
    }

    // The payment ledger row records the charge itself, not member state, so it
    // is written for a non-governing subscription too.
    // Only log payment for renewals, not the initial subscription (checkout already logged it)
    if (billingReason !== "subscription_create") {
      await insertPayment(supabase, {
        user_id: profile.id,
        stripe_customer_id: stripeCustomerId,
        stripe_event_id: event.id,
        amount: invoice.amount_paid || 0,
        currency: invoice.currency || "usd",
        status: "succeeded",
        payment_type: "subscription",
        description: "Recurring membership payment",
      });
    }
  } else {
    log("WARNING: No profile found for invoice.payment_succeeded", { stripeCustomerId });
  }

  // Ambassador referral conversion tracking
  // Trigger: 2nd invoice (first full billing cycle paid)
  // billing_reason === 'subscription_cycle' indicates a renewal invoice
  try {
    const subscriptionId = typeof invoice.subscription === "string"
      ? invoice.subscription
      : null;

    if (billingReason === "subscription_cycle" && subscriptionId) {
      const { data: refRow, error: refLookupErr } = await supabase
        .from("ambassador_referrals")
        .select("id, status, tier")
        .eq("stripe_subscription_id", subscriptionId)
        .eq("status", "signed_up")
        .maybeSingle();

      if (refLookupErr) {
        log("Ambassador referral lookup failed on conversion", {
          error: refLookupErr.message,
        });
      } else if (refRow) {
        const payoutsOn = await businessReferralPayoutsEnabled(supabase);
        if (refRow.tier === "business" && !payoutsOn) {
          log("Ambassador business referral conversion skipped (payouts off)", {
            referralId: refRow.id,
            subscriptionId,
          });
        } else {
        const { error: convErr } = await supabase
          .from("ambassador_referrals")
          .update({
            status: "converted",
            converted_at: new Date().toISOString(),
            payout_status: "owed",
          })
          .eq("id", refRow.id)
          .eq("status", "signed_up");  // Idempotency guard

        if (convErr) {
          log("Ambassador referral conversion update failed", {
            referralId: refRow.id,
            error: convErr.message,
          });
        } else {
          log("Ambassador referral converted", {
            referralId: refRow.id,
            subscriptionId,
          });
        }
        }
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log("Ambassador conversion processing failed (non-blocking)", {
      error: msg,
    });
  }

  // Member referral conversion tracking (referrals ledger) — twin of the
  // ambassador block above, same trigger: the referred member's second monthly
  // payment is the first billing_reason='subscription_cycle' invoice.
  // pending -> converted / payout_status owed / converted_at. The .eq('status',
  // 'pending') on the update is the idempotency guard; the outer
  // processed_webhook_events marker dedupes the event itself.
  try {
    const subscriptionId = typeof invoice.subscription === "string"
      ? invoice.subscription
      : null;

    if (billingReason === "subscription_cycle" && subscriptionId) {
      const memberPayoutsOn = await businessReferralPayoutsEnabled(supabase);
      if (!memberPayoutsOn) {
        log("Member referral conversion skipped (payouts off)", { subscriptionId });
      } else {
      const { data: memberRef, error: memberRefErr } = await supabase
        .from("referrals")
        .select("id, referrer_profile_id, referred_name, amount_cents")
        .eq("stripe_subscription_id", subscriptionId)
        .eq("status", "pending")
        .maybeSingle();

      if (memberRefErr) {
        log("Member referral lookup failed on conversion", { error: memberRefErr.message });
      } else if (memberRef) {
        const convertedAt = new Date().toISOString();
        const { data: flipped, error: flipErr } = await supabase
          .from("referrals")
          .update({
            status: "converted",
            converted_at: convertedAt,
            payout_status: "owed",
          })
          .eq("id", memberRef.id)
          .eq("status", "pending") // idempotency guard
          .select("id");

        if (flipErr) {
          log("Member referral conversion update failed", { referralId: memberRef.id, error: flipErr.message });
        } else if (!flipped || flipped.length === 0) {
          log("Member referral already converted, nothing to do", { referralId: memberRef.id });
        } else {
          log("Member referral converted", { referralId: memberRef.id, subscriptionId });
          await notifyReferrerEarned(supabase, {
            referralId: memberRef.id as string,
            referrerProfileId: memberRef.referrer_profile_id as string | null,
            referredName: (memberRef.referred_name as string | null) ?? null,
            amountCents: (memberRef.amount_cents as number) ?? 25000,
          });
        }
      }
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log("Member referral conversion processing failed (non-blocking)", { error: msg });
  }
}

/**
 * Referrer-facing notice on the owed flip: bell row + email. The dashboard card
 * reads the referrals row itself, so nothing else is written. Non-blocking.
 */
async function notifyReferrerEarned(
  supabase: ReturnType<typeof createClient>,
  args: { referralId: string; referrerProfileId: string | null; referredName: string | null; amountCents: number },
) {
  if (!args.referrerProfileId) return;
  try {
    const { data: referrer } = await supabase
      .from("profiles")
      .select("id, full_name, email")
      .eq("id", args.referrerProfileId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!referrer) return;

    const dest = await resolveMemberPayoutDestination(supabase, args.referrerProfileId);
    const needsSetup = needsPayoutSetup(dest);
    const amountDollars = (args.amountCents / 100).toFixed(0);
    const who = args.referredName?.trim() || "a new member";
    const message = needsSetup
      ? `You earned $${amountDollars} for referring ${who}. Set up payouts to receive it.`
      : `You earned $${amountDollars} for referring ${who}. It pays out on the next Monday run.`;

    const { error: bellErr } = await supabase.from("notifications").insert({
      user_id: referrer.id,
      type: "referral_earned",
      notification_type: "referral_earned",
      title: `You earned $${amountDollars}`,
      message,
      action_url: "/dashboard?tab=referrals",
    });
    if (bellErr) log("Referral earned bell insert failed (non-blocking)", { error: bellErr.message });

    if (referrer.email) {
      const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
      const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
      const siteUrl = Deno.env.get("SITE_URL") ?? "https://704collective.com";
      const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({
          to: referrer.email,
          template: "member-referral-earned",
          skipCc: true,
          data: {
            name: referrer.full_name ?? "Member",
            referredName: who,
            amountDollars,
            needsSetup,
            dashboardUrl: `${siteUrl}/dashboard?tab=referrals`,
          },
        }),
      });
      if (!res.ok) log("Referral earned email failed (non-blocking)", { status: res.status });
      else log("Referral earned email sent", { referralId: args.referralId });
    }
  } catch (e) {
    log("notifyReferrerEarned failed (non-blocking)", { error: e instanceof Error ? e.message : String(e) });
  }
}

async function handleInvoicePaymentFailed(
  event: Stripe.Event,
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>
) {
  const invoice = event.data.object as Stripe.Invoice;
  const stripeCustomerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : (invoice.customer as Stripe.Customer)?.id || null;

  if (!stripeCustomerId) {
    log("No customer ID on failed invoice, skipping");
    return;
  }

  // Wave H2 wall: listing product -> listing path, nothing below runs.
  if (isListingProduct(invoiceProductId(invoice))) {
    await handleListingInvoice(event, invoice, supabase, "failed");
    return;
  }

  const profile = await findProfileByCustomerId(supabase, stripeCustomerId);

  if (profile) {
    // Membership guard: with more than one live membership subscription on the
    // customer, only the governing one may change member state. A lookup
    // failure throws here, before any write, so Stripe retries the event.
    const memberStateIgnored = await isNonGoverningMembershipEvent(
      stripe,
      supabase,
      event,
      profile,
      stripeCustomerId,
      invoiceSubscriptionId(invoice),
    );

    if (!memberStateIgnored) {
      await supabase
        .from("profiles")
        .update({ subscription_status: "past_due" })
        .eq("id", profile.id);
      log("Profile marked past_due", { userId: profile.id });

      // Sweep-aware: also update people.member_status to past_due. Identity via the
      // shared resolver.
      try {
        const { personId, via } = await resolvePerson(supabase, {
          authUserId: profile.id,
          email: profile.email ?? undefined,
          profile,
          source: "stripe_webhook",
          mint: true,
        });
        if (personId) {
          await supabase
            .from("people")
            .update({ member_status: "past_due", updated_at: new Date().toISOString() })
            .eq("id", personId);
          log("People row synced to past_due", { personId, via, source: "invoice.payment_failed" });
        }
      } catch (syncErr) {
        log("People sync failed (non-blocking)", { error: syncErr instanceof Error ? syncErr.message : String(syncErr), source: "invoice.payment_failed" });
      }
    }

    // The payment ledger row records the failed charge itself, not member
    // state, so it is written for a non-governing subscription too.
    await insertPayment(supabase, {
      user_id: profile.id,
      stripe_customer_id: stripeCustomerId,
      stripe_event_id: event.id,
      amount: invoice.amount_due || 0,
      currency: invoice.currency || "usd",
      status: "failed",
      payment_type: "subscription",
      description: "Failed membership payment",
    });
  } else {
    log("WARNING: No profile found for invoice.payment_failed", { stripeCustomerId });
  }
}

async function handleSubscriptionDeleted(
  event: Stripe.Event,
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>
) {
  const subscription = event.data.object as Stripe.Subscription;
  const stripeCustomerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : (subscription.customer as Stripe.Customer)?.id || null;

  if (!stripeCustomerId) {
    log("No customer ID on deleted subscription, skipping");
    return;
  }

  // Wave H2 wall: listing product -> listing path, nothing below runs.
  if (isListingProduct(subscriptionProductId(subscription))) {
    await handleListingSubscriptionChange(event, subscription, supabase);
    return;
  }

  const profile = await findProfileByCustomerId(supabase, stripeCustomerId);

  // Membership guard, before any write: ask Stripe once whether this customer
  // still has ANOTHER live membership subscription. If it does, the membership
  // did not end (for example the old social plan closing after an upgrade to
  // business), so nothing below runs. A lookup failure throws here so the
  // processed marker is rolled back and Stripe retries; it never falls through
  // to the teardown.
  const liveMemberships = await listLiveMembershipSubscriptions(stripe, stripeCustomerId, event.type);
  const otherLive = liveMemberships.filter((sub) => sub.id !== subscription.id);
  if (otherLive.length > 0) {
    await journalIgnoredEvent(supabase, {
      event,
      reason: "other_live_membership",
      detail: "this subscription ended but the customer still has another live membership subscription, so the member was left untouched.",
      stripeCustomerId,
      profileId: profile?.id ?? null,
      pointerBefore: profile?.subscription_id ?? null,
      eventSubscriptionId: subscription.id,
      keptSubscriptionId: governingMembershipId(otherLive, profile?.subscription_id),
      liveSubscriptionIds: otherLive.map((sub) => sub.id),
    });
    return;
  }

  if (profile) {
    await supabase
      .from("profiles")
      .update({
        subscription_status: "canceled",
        subscription_id: null,
        cancel_at_period_end: false,
        canceled_at: new Date().toISOString(),
      })
      .eq("id", profile.id);
    log("Subscription canceled", { userId: profile.id });

    // Hub seat cascade: a canceled member leaves every hub in the same event
    // handling as the status write. Not best-effort - a failure here throws so
    // the processed marker is rolled back and Stripe retries the whole handler
    // (every step above and below is idempotent). Business cards are NOT
    // deleted; the public card route gates on membership state at read time.
    await removeHubSeats(supabase, profile.id, "subscription.deleted");

    // Sweep-aware: also update people.member_status to canceled + stamp canceled_at.
    // Identity via the shared resolver. 'canceled' is the word for a membership that
    // ended; 'inactive' used to be written here and meant the same thing, which left
    // it indistinguishable from the never-was rows the old backfills produced.
    try {
      const { personId, via } = await resolvePerson(supabase, {
        authUserId: profile.id,
        email: profile.email ?? undefined,
        profile,
        source: "stripe_webhook",
        mint: true,
      });
      if (personId) {
        await supabase
          .from("people")
          .update({
            member_status: "canceled",
            canceled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", personId);
        log("People row synced to canceled", { personId, via, source: "subscription.deleted" });
      }
    } catch (syncErr) {
      log("People sync failed (non-blocking)", { error: syncErr instanceof Error ? syncErr.message : String(syncErr), source: "subscription.deleted" });
    }

    // Additive: enroll the canceled member into the Member Win-back drip.
    // Best-effort - must NEVER break the cancellation above. Looks the campaign up
    // by trigger_type (stable across rebuilds), not a hardcoded UUID. Dedup guard
    // skips if they already have an active enrollment. process-drips sends step 1
    // on its next hourly run, and its active-member guard re-checks at send time.
    try {
      const enrollEmail = (profile.email ?? "").trim();
      // Comped members never get the win-back drip (profiles.membership_override /
      // comp_reason - see _shared/compedMember.ts). Read from the profile row as it
      // was BEFORE this handler's status write, which does not touch those columns.
      const comped = compedReason(profile as { membership_override?: boolean | null; comp_reason?: string | null });
      if (comped) {
        log("Win-back enrollment skipped - comped member - no win-back", { email: enrollEmail, comped_by: comped });
      } else if (enrollEmail) {
        const { data: wbCampaign } = await supabase
          .from("drip_campaigns")
          .select("id, status")
          .eq("trigger_type", "member_canceled")
          .eq("status", "active")
          .limit(1)
          .maybeSingle();
        if (wbCampaign?.id) {
          const { data: existing } = await supabase
            .from("drip_enrollments")
            .select("id")
            .eq("drip_campaign_id", wbCampaign.id)
            .ilike("contact_email", enrollEmail)
            .eq("status", "active")
            .limit(1)
            .maybeSingle();
          if (existing) {
            log("Win-back enrollment skipped - already active", { email: enrollEmail });
          } else {
            const { error: enrollErr } = await supabase
              .from("drip_enrollments")
              .insert({
                drip_campaign_id: wbCampaign.id,
                contact_email: enrollEmail,
                contact_name: profile.full_name ?? null,
                current_step: 0,
                status: "active",
                next_send_at: new Date().toISOString(),
                enrolled_at: new Date().toISOString(),
                metadata: { source: "stripe_webhook_subscription_deleted" },
              });
            if (enrollErr) {
              log("Win-back enrollment insert failed (non-blocking)", { error: enrollErr.message });
            } else {
              log("Win-back enrollment created", { email: enrollEmail, campaignId: wbCampaign.id });
            }
          }
        } else {
          log("No active member_canceled campaign found, skipping win-back enrollment");
        }
      }
    } catch (enrollCatch) {
      log("Win-back enrollment threw (non-blocking)", { error: enrollCatch instanceof Error ? enrollCatch.message : String(enrollCatch) });
    }
  } else {
    log("WARNING: No profile found for subscription.deleted", { stripeCustomerId });
  }

    // Additive: void this person's credentials in the new schema.
    // Best-effort - must not break the profiles cancellation above.
    try {
      await voidPersonCredentials(supabase, stripeCustomerId, profile);
    } catch (voidErr) {
      log("voidPersonCredentials threw (non-blocking)", {
        error: voidErr instanceof Error ? voidErr.message : String(voidErr),
      });
    }

  // Ambassador referral churn tracking
  // If subscription cancels BEFORE conversion, mark referral as churned.
  // Already-converted referrals are NOT churned (they earned their commission already).
  try {
    const { data: refRow, error: refLookupErr } = await supabase
      .from("ambassador_referrals")
      .select("id, status")
      .eq("stripe_subscription_id", subscription.id)
      .eq("status", "signed_up")
      .maybeSingle();

    if (refLookupErr) {
      log("Ambassador referral churn lookup failed", {
        error: refLookupErr.message,
      });
    } else if (refRow) {
      const { error: churnErr } = await supabase
        .from("ambassador_referrals")
        .update({ status: "churned" })
        .eq("id", refRow.id)
        .eq("status", "signed_up");  // Idempotency

      if (churnErr) {
        log("Ambassador referral churn update failed", {
          referralId: refRow.id,
          error: churnErr.message,
        });
      } else {
        log("Ambassador referral churned (cancelled before conversion)", {
          referralId: refRow.id,
          subscriptionId: subscription.id,
        });
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log("Ambassador churn processing failed (non-blocking)", {
      error: msg,
    });
  }
}

// A Stripe pause with no resumes_at is open-ended. The dashboard reads any
// future subscription_paused_until as "paused"; this far-future stamp says
// "paused until someone resumes it" without inventing a status word.
const INDEFINITE_PAUSE_SENTINEL = "2999-01-01T00:00:00.000Z";

async function handleSubscriptionUpdated(
  event: Stripe.Event,
  stripe: Stripe,
  supabase: ReturnType<typeof createClient>
) {
  const subscription = event.data.object as Stripe.Subscription;
  const stripeCustomerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : (subscription.customer as Stripe.Customer)?.id || null;

  if (!stripeCustomerId) {
    log("No customer ID on updated subscription, skipping");
    return;
  }

  // Wave H2 wall: listing product -> listing path, nothing below runs.
  if (isListingProduct(subscriptionProductId(subscription))) {
    await handleListingSubscriptionChange(event, subscription, supabase);
    return;
  }

  const statusMap: Record<string, string> = {
    active: "active",
    past_due: "past_due",
    canceled: "canceled",
    unpaid: "past_due",
    trialing: "active",
  };

  const mappedStatus = statusMap[subscription.status] || null;
  if (!mappedStatus) {
    log("Unmapped subscription status, skipping update", { status: subscription.status });
    // Still nothing is written to the member. Journal the skip when this
    // customer has a live membership other than this subscription.
    await journalNotLiveSubscriptionUpdate(stripe, supabase, event, stripeCustomerId, subscription.id);
    return;
  }

  const profile = await findProfileByCustomerId(supabase, stripeCustomerId);

  // Membership guard: with more than one live membership subscription on the
  // customer, only the governing one may change member state. A lookup failure
  // throws here, before any write, so Stripe retries the event.
  if (
    profile &&
    (await isNonGoverningMembershipEvent(stripe, supabase, event, profile, stripeCustomerId, subscription.id))
  ) {
    return;
  }

  if (profile) {
    const updates: Record<string, unknown> = {
      subscription_status: mappedStatus,
      // A canceled subscription id is not a live pointer; null it here the way
      // handleSubscriptionDeleted does, so a missed `deleted` event cannot leave
      // a stale id on a canceled row (Wave 10 residue class).
      subscription_id: mappedStatus === "canceled" ? null : subscription.id,
      cancel_at_period_end: subscription.cancel_at_period_end === true,
    };
    // In Basil API, current_period_end moved to item level
    const itemPeriodEnd = subscription.items?.data?.[0]?.current_period_end;
    if (typeof itemPeriodEnd === "number") {
      updates.subscription_ends_at = new Date(itemPeriodEnd * 1000).toISOString();
    } else if (typeof itemPeriodEnd === "string") {
      updates.subscription_ends_at = new Date(itemPeriodEnd).toISOString();
    }
    // Stamp canceled_at when Stripe reports the subscription as canceled.
    if (mappedStatus === "canceled") {
      updates.canceled_at = new Date().toISOString();
    }
    // Wave 10 pause mirror. Stripe pauses by setting pause_collection while the
    // subscription status stays 'active'; the status word 'paused' is never
    // written. Mirror the pause onto subscription_paused_until in BOTH
    // directions: set -> resumes_at (or the indefinite sentinel when Stripe has
    // no resume date), cleared -> null. This is what lets the two hand-paused
    // members become visible to the database on their next event.
    const pauseCollection = (subscription as unknown as { pause_collection?: { resumes_at?: number | null } | null }).pause_collection;
    if (pauseCollection) {
      updates.subscription_paused_until = pauseCollection.resumes_at
        ? new Date(pauseCollection.resumes_at * 1000).toISOString()
        : INDEFINITE_PAUSE_SENTINEL;
    } else {
      updates.subscription_paused_until = null;
    }
    await supabase.from("profiles").update(updates).eq("id", profile.id);
    log("Subscription status synced", { userId: profile.id, status: mappedStatus });

    // Sweep-aware: also update people.member_status with the mapped status. The two
    // sides use the same words, so the mapped status passes straight through:
    // active/past_due/canceled all mean on people exactly what they mean on profiles.
    try {
      const peopleStatus = mappedStatus;
      const peopleUpdates: Record<string, unknown> = {
        member_status: peopleStatus,
        updated_at: new Date().toISOString(),
      };
      if (mappedStatus === "canceled") {
        peopleUpdates.canceled_at = new Date().toISOString();
      }
      // Identity via the shared resolver.
      const { personId, via } = await resolvePerson(supabase, {
        authUserId: profile.id,
        email: profile.email ?? undefined,
        profile,
        source: "stripe_webhook",
        mint: true,
      });
      if (personId) {
        await supabase
          .from("people")
          .update(peopleUpdates)
          .eq("id", personId);
        log("People row synced", { personId, via, peopleStatus, source: "subscription.updated" });
      }
    } catch (syncErr) {
      log("People sync failed (non-blocking)", { error: syncErr instanceof Error ? syncErr.message : String(syncErr), source: "subscription.updated" });
    }

    const prevStatus = (event.data.previous_attributes as { status?: string } | undefined)?.status;
    const becameLive =
      mappedStatus === "active" &&
      typeof prevStatus === "string" &&
      prevStatus !== "active" &&
      prevStatus !== "trialing";
    if (becameLive) {
      // After profile/people writes. Fire-and-forget: never await, never throw.
      // 3s abort so a hung wallet function cannot pin the isolate. Webhook stays 200.
      try {
        const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
        const serviceKey = Deno.env.get("WALLET_PUSH_SECRET") ?? "";
        const signal = AbortSignal.timeout(3000);
        const headers = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceKey}`,
        };
        void fetch(`${supabaseUrl}/functions/v1/send-apple-wallet-push`, {
          method: "POST",
          headers,
          body: JSON.stringify({ serialNumber: profile.id }),
          signal,
        })
          .then((res) => log("send-apple-wallet-push reactivate result", { status: res.status }))
          .catch((e: unknown) =>
            log("send-apple-wallet-push reactivate dispatch skipped/failed (non-blocking)", {
              error: String(e),
            }),
          );
        void fetch(`${supabaseUrl}/functions/v1/update-google-wallet-pass`, {
          method: "POST",
          headers,
          body: JSON.stringify({ serialNumber: profile.id, active: true }),
          signal,
        })
          .then((res) => log("update-google-wallet-pass reactivate result", { status: res.status }))
          .catch((e: unknown) =>
            log("update-google-wallet-pass reactivate dispatch skipped/failed (non-blocking)", {
              error: String(e),
            }),
          );
        log("Wallet reactivation dispatched", { serialNumber: profile.id, prevStatus });
      } catch (reactivateErr) {
        log("Wallet reactivation block threw (non-blocking)", {
          error: reactivateErr instanceof Error ? reactivateErr.message : String(reactivateErr),
        });
      }
    }
  } else {
    log("WARNING: No profile found for subscription.updated", { stripeCustomerId });
  }
}

// ── main handler ─────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    log("Webhook received");

    const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
    if (!webhookSecret) throw new Error("STRIPE_WEBHOOK_SECRET not set");

    const stripe = getStripe();
    const supabase = getSupabaseAdmin();

    // Read raw body for signature verification
    const rawBody = await req.text();
    const signature = req.headers.get("stripe-signature");

    if (!signature) {
      log("Missing stripe-signature header");
      return new Response("Missing stripe-signature header", { status: 400 });
    }

    // Verify webhook signature
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log("Signature verification failed", { error: msg });
      return new Response("Webhook signature verification failed", { status: 400 });
    }

    log("Event verified", { id: event.id, type: event.type });

    // Atomic idempotency: insert-or-ignore in one operation
    const { data: inserted, error: idempotencyErr } = await supabase
      .from("processed_webhook_events")
      .upsert(
        { stripe_event_id: event.id, event_type: event.type },
        { onConflict: "stripe_event_id", ignoreDuplicates: true }
      )
      .select("stripe_event_id");

    if (idempotencyErr) {
      log("Idempotency check error", { error: idempotencyErr.message });
      return new Response("Internal error", { status: 500 });
    }

    if (!inserted || inserted.length === 0) {
      log("Event already processed, skipping", { id: event.id });
      return new Response(JSON.stringify({ received: true, message: "Event already processed" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Route to handler. If a handler throws, delete the processed marker
    // so Stripe's retry re-runs the handler (the marker was inserted upfront
    // for atomic idempotency; on failure it must be rolled back manually).
    try {
    switch (event.type) {
      case "checkout.session.completed":
        await handleCheckoutCompleted(event, stripe, supabase);
        break;
      case "invoice.payment_succeeded":
        await handleInvoicePaymentSucceeded(event, stripe, supabase);
        break;
      case "invoice.payment_failed":
        await handleInvoicePaymentFailed(event, stripe, supabase);
        break;
      case "customer.subscription.deleted":
        await handleSubscriptionDeleted(event, stripe, supabase);
        break;
      case "customer.subscription.updated":
        await handleSubscriptionUpdated(event, stripe, supabase);
        break;
      case "account.updated": {
        const account = event.data.object as Stripe.Account;
        const ambassadorId = account.metadata?.ambassador_id;
        // Member-referrer Connect accounts carry referrer_profile_id instead.
        // Same status derivation as ambassadors, written to member_payout_accounts.
        // NOTE: the Stripe endpoint must be subscribed to account.updated (Connect)
        // for either branch to ever run; today it is not (see cursor_report_phase2build.md).
        const referrerProfileId = account.metadata?.referrer_profile_id;
        if (!ambassadorId && referrerProfileId) {
          let memberStatus = 'onboarding';
          if (account.details_submitted && account.charges_enabled && account.payouts_enabled) {
            memberStatus = 'active';
          } else if (account.requirements?.disabled_reason) {
            memberStatus = 'restricted';
          }
          const memberUpdates: Record<string, unknown> = {
            stripe_account_id: account.id,
            stripe_account_status: memberStatus,
          };
          if (memberStatus === 'active') {
            const { data: mpa } = await supabase
              .from('member_payout_accounts')
              .select('stripe_onboarding_completed_at')
              .eq('profile_id', referrerProfileId)
              .maybeSingle();
            if (!mpa?.stripe_onboarding_completed_at) {
              memberUpdates.stripe_onboarding_completed_at = new Date().toISOString();
            }
          }
          const { error: mpaErr } = await supabase
            .from('member_payout_accounts')
            .upsert({ profile_id: referrerProfileId, ...memberUpdates }, { onConflict: 'profile_id' });
          if (mpaErr) {
            log("Failed to update member payout account from account.updated", { referrerProfileId, error: mpaErr.message });
          } else {
            log("Member payout account status updated", { referrerProfileId, status: memberStatus });
          }
          break;
        }
        if (!ambassadorId) {
          log("account.updated event without ambassador_id metadata, ignoring", { account_id: account.id });
          break;
        }
        let newStatus = 'onboarding';
        if (account.details_submitted && account.charges_enabled && account.payouts_enabled) {
          newStatus = 'active';
        } else if (account.requirements?.disabled_reason) {
          newStatus = 'restricted';
        }
        const updates: Record<string, unknown> = { stripe_account_status: newStatus };
        if (newStatus === 'active') {
          // Only stamp the completion time once; fetch current value first.
          const { data: ambRow } = await supabase
            .from('ambassadors')
            .select('stripe_onboarding_completed_at')
            .eq('id', ambassadorId)
            .maybeSingle();
          if (!ambRow?.stripe_onboarding_completed_at) {
            updates.stripe_onboarding_completed_at = new Date().toISOString();
          }
        }
        const { error: updErr } = await supabase
          .from('ambassadors')
          .update(updates)
          .eq('id', ambassadorId);
        if (updErr) {
          log("Failed to update ambassador status from account.updated", { ambassadorId, error: updErr.message });
        } else {
          log("Ambassador Stripe account status updated", { ambassadorId, status: newStatus });
        }
        break;
      }
      default:
        log("Unhandled event type", { type: event.type });
        break;
    }
    } catch (handlerErr) {
      const hMsg = handlerErr instanceof Error ? handlerErr.message : String(handlerErr);
      log("Handler failed - removing processed marker so Stripe retry re-runs", {
        id: event.id,
        type: event.type,
        error: hMsg,
      });
      const { error: cleanupErr } = await supabase
        .from("processed_webhook_events")
        .delete()
        .eq("stripe_event_id", event.id);
      if (cleanupErr) {
        log("CRITICAL: failed to delete processed marker after handler error - this event will NOT be retried", {
          id: event.id,
          error: cleanupErr.message,
        });
      }
      return new Response(JSON.stringify({ error: "Handler failed" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[STRIPE-WEBHOOK] Internal error:", msg);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
