import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { createRateLimiter } from '@/lib/upstash';
import { getRequestIp } from '@/lib/getRequestIp';
import { recordRateLimit429 } from '@/lib/rateLimitMetrics';

const limiter = createRateLimiter('business-application-payment', 20);

function buildSupabase(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            /* Route Handler cookie edge cases */
          }
        },
      },
    }
  );
}

// GET -- card needed is decided by THIS application, not by whether the Stripe
// customer happens to have any card. A returning applicant whose card is already
// recorded still gets hasPaymentMethod true. Everyone else sees the card form.
export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const supabase = buildSupabase(cookieStore);

  const { data: { user } } = await supabase.auth.getUser();

  const identifier = user?.id ?? getRequestIp(request);
  const { success } = await limiter.limit(identifier);
  if (!success) {
    await recordRateLimit429(request, '/api/business-application-payment');
    return NextResponse.json(
      { error: 'Too many requests', message: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { data: application, error: appError } = await supabase
      .from('business_applications')
      .select('card_saved')
      .eq('profile_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (appError) throw appError;

    return NextResponse.json({
      hasPaymentMethod: application?.card_saved === true,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('business-application-payment GET error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// POST -- create (or reuse) a Stripe Customer and return a SetupIntent client secret
export async function POST(request: NextRequest) {
  const cookieStore = await cookies();
  const supabase = buildSupabase(cookieStore);

  const { data: { user } } = await supabase.auth.getUser();

  const identifier = user?.id ?? getRequestIp(request);
  const { success } = await limiter.limit(identifier);
  if (!success) {
    await recordRateLimit429(request, '/api/business-application-payment');
    return NextResponse.json(
      { error: 'Too many requests', message: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2026-02-25.clover',
    });

    // Fetch the most recent business application for this user
    const { data: application, error: appError } = await supabase
      .from('business_applications')
      .select('id, stripe_customer_id, stripe_setup_intent_id, card_saved')
      .eq('profile_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (appError) throw appError;

    if (!application) {
      return NextResponse.json(
        { error: 'No application to attach payment to' },
        { status: 400 }
      );
    }

    // A stray POST must never replace a confirmed SetupIntent with a new one.
    if (application.card_saved === true) {
      return NextResponse.json(
        { error: 'A card is already recorded on this application' },
        { status: 409 }
      );
    }

    // Look up existing Stripe customer ID from profile
    const { data: profile } = await supabase
      .from('profiles')
      .select('stripe_customer_id, full_name, email, phone')
      .eq('id', user.id)
      .maybeSingle();

    let stripeCustomerId = profile?.stripe_customer_id as string | null | undefined;

    // Create a new Stripe customer if one does not exist yet
    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: profile?.email ?? user.email ?? undefined,
        name: profile?.full_name ?? undefined,
        phone: profile?.phone ?? undefined,
        metadata: { supabase_user_id: user.id },
      });

      stripeCustomerId = customer.id;

      // Persist the new customer ID back to the profile. stripe_customer_id is
      // not a member-editable column (profiles_guard_columns blocks it for the
      // caller's own session), so this one write runs under the service role.
      const admin = createServiceClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { persistSession: false } }
      );
      const { error: profileUpdateError } = await admin
        .from('profiles')
        .update({ stripe_customer_id: stripeCustomerId })
        .eq('id', user.id);

      if (profileUpdateError) {
        console.error(
          'Failed to save stripe_customer_id to profile:',
          profileUpdateError.message
        );
      }
    }

    // Create a SetupIntent so the applicant can save a card without being charged.
    // usage: 'off_session' allows the card to be charged later (on admin approval).
    const setupIntent = await stripe.setupIntents.create({
      customer: stripeCustomerId,
      payment_method_types: ['card'],
      usage: 'off_session',
    });

    // Record the customer ID and SetupIntent ID on the application row
    const { error: appUpdateError } = await supabase
      .from('business_applications')
      .update({
        stripe_customer_id: stripeCustomerId,
        stripe_setup_intent_id: setupIntent.id,
      })
      .eq('id', application.id);

    if (appUpdateError) {
      console.error(
        'Failed to save Stripe IDs to business_application:',
        appUpdateError.message
      );
    }

    return NextResponse.json({
      clientSecret: setupIntent.client_secret,
      customerId: stripeCustomerId,
      setupIntentId: setupIntent.id,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('business-application-payment POST error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// PATCH -- confirm a card really was saved, then stamp card_saved on the application.
//
// The client tells us nothing here. We read the SetupIntent id off the applicant's
// own application row, retrieve it from Stripe server-side, and stamp card_saved
// ONLY when Stripe itself reports status 'succeeded'. A client that lies, replays,
// or calls this early gets card_saved:false and no write.
export async function PATCH(request: NextRequest) {
  const cookieStore = await cookies();
  const supabase = buildSupabase(cookieStore);

  const { data: { user } } = await supabase.auth.getUser();

  const identifier = user?.id ?? getRequestIp(request);
  const { success } = await limiter.limit(identifier);
  if (!success) {
    await recordRateLimit429(request, '/api/business-application-payment');
    return NextResponse.json(
      { error: 'Too many requests', message: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { data: application, error: appError } = await supabase
      .from('business_applications')
      .select('id, stripe_customer_id, stripe_setup_intent_id, card_saved')
      .eq('profile_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (appError) throw appError;

    if (!application) {
      return NextResponse.json({ error: 'No application found' }, { status: 400 });
    }

    // Already stamped: idempotent, and still no write.
    if (application.card_saved) {
      return NextResponse.json({ card_saved: true, status: 'already_saved' });
    }

    // No SetupIntent on the row means nothing was ever set up to succeed.
    if (!application.stripe_setup_intent_id) {
      return NextResponse.json(
        { card_saved: false, status: 'no_setup_intent' },
        { status: 400 }
      );
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2026-02-25.clover',
    });

    const setupIntent = await stripe.setupIntents.retrieve(
      application.stripe_setup_intent_id as string
    );

    // Stripe is the only authority on whether a card landed.
    if (setupIntent.status !== 'succeeded') {
      return NextResponse.json({ card_saved: false, status: setupIntent.status });
    }

    // The intent must belong to this application's customer.
    const intentCustomer =
      typeof setupIntent.customer === 'string'
        ? setupIntent.customer
        : setupIntent.customer?.id ?? null;
    if (
      application.stripe_customer_id &&
      intentCustomer !== application.stripe_customer_id
    ) {
      console.error('business-application-payment PATCH: SetupIntent customer mismatch');
      return NextResponse.json({ card_saved: false, status: 'customer_mismatch' }, { status: 409 });
    }

    const paymentMethodId =
      typeof setupIntent.payment_method === 'string'
        ? setupIntent.payment_method
        : setupIntent.payment_method?.id ?? null;

    const { error: stampError } = await supabase
      .from('business_applications')
      .update({
        card_saved: true,
        stripe_payment_method_id: paymentMethodId,
      })
      .eq('id', application.id);

    if (stampError) {
      console.error('Failed to stamp card_saved:', stampError.message);
      return NextResponse.json({ error: 'Failed to record saved card' }, { status: 500 });
    }

    return NextResponse.json({ card_saved: true, status: 'succeeded' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('business-application-payment PATCH error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}