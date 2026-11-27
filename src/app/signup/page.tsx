'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SOCIAL_TIER } from '@/lib/pricing';
import { BF_SALE, isBfSaleActive } from '@/lib/bfWindow';
import { useRouter } from 'next/navigation';
import Nav from '@/components/Nav';
import { MarketingPageRoot } from '@/components/MarketingPageRoot';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { sendSocialSignupConfirmationEmail } from '@/app/actions/transactionalEmails';
import { toast } from 'sonner';
import { Loader2, Crown, Ticket, X } from 'lucide-react';
import TurnstileWidget, { TURNSTILE_ENABLED, type TurnstileWidgetHandle } from '@/components/TurnstileWidget';
import { InAppBrowserBanner } from '@/components/InAppBrowserBanner';
import { HeardAboutField } from '@/components/HeardAboutField';
import type { HeardAboutValue } from '@/lib/heardAbout';
import { readAttributionPayload, readSourceTouches } from '@/lib/attribution';

type Step = 'form' | 'verify' | 'choice';

/** Safe internal redirect from ?redirect=, or null. */
function signupRedirectTarget(): string | null {
  if (typeof window === 'undefined') return null;
  const wanted = new URLSearchParams(window.location.search).get('redirect');
  if (wanted && wanted.startsWith('/') && !wanted.startsWith('//')) return wanted;
  return null;
}

export default function SignupPage() {
  usePageTitle('Sign Up | 704 Collective');
  const router = useRouter();
  const [step, setStep] = useState<Step>('form');
  const [bfSaleActive, setBfSaleActive] = useState(false);
  useEffect(() => { setBfSaleActive(isBfSaleActive()); }, []);

  // Safety net: if the user arrives here with a live OAuth session but no
  // profile row (ghost session), sign them out so subsequent login attempts
  // start fresh instead of looping back here indefinitely.
  useEffect(() => {
    const clearGhostSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: profile } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', session.user.id)
        .maybeSingle();
      if (!profile) {
        await supabase.auth.signOut();
      }
    };
    clearGhostSession();
  }, []);

  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);

  // Form fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName]   = useState('');
  const [email, setEmail]         = useState('');
  const [phone, setPhone]         = useState('');
  const [password, setPassword]   = useState('');
  const [heard, setHeard] = useState<HeardAboutValue | ''>('');
  const [heardOther, setHeardOther] = useState('');
  const [heardError, setHeardError] = useState<string | null>(null);
  const [showPartnerBanner, setShowPartnerBanner] = useState(true);
  const [captchaToken, setCaptchaToken] = useState('');
  const turnstileRef = useRef<TurnstileWidgetHandle>(null);

  // --- Auto-detect email confirmation while on the verify screen ---
  // With "Confirm email" ON, signUp returns no session. A session only
  // appears once the user clicks the confirmation link in this browser.
  // We listen for that (including clicks in another tab, via storage sync)
  // and also poll as a backstop, then advance automatically. No fake button.
  useEffect(() => {
    if (step !== 'verify') return;

    let cancelled = false;

    const advanceIfConfirmed = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!cancelled && session?.user?.email_confirmed_at) {
        const dest = signupRedirectTarget();
        if (dest) {
          router.push(dest);
          return;
        }
        setStep('choice');
      }
    };

    // Check immediately in case confirmation already happened.
    advanceIfConfirmed();

    // Fires when a session appears in this browser (this tab or another tab).
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled && session?.user?.email_confirmed_at) {
        setStep('choice');
      }
    });

    // Backstop poll in case the cross-tab storage event is missed.
    const interval = setInterval(advanceIfConfirmed, 4000);

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      clearInterval(interval);
    };
  }, [step, router]);

  // --- Step 1: Create account ---
  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim() || !email.trim() || !phone.trim() || !password.trim()) {
      toast.error('Please fill out all fields');
      return;
    }
    if (password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (heard === '' || (heard === 'other' && heardOther.trim().length === 0)) {
      setHeardError(heard === 'other' ? 'Tell us how you heard about us.' : 'Choose how you heard about us.');
      return;
    }
    setHeardError(null);

    setLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const fullName = `${firstName.trim()} ${lastName.trim()}`;

      const blockRes = await fetch('/api/signup-email-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const blockJson = (await blockRes.json().catch(() => null)) as
        | { blocked?: boolean; error?: string }
        | null;
      if (blockRes.status === 403 || blockJson?.blocked) {
        toast.error(blockJson?.error || "This email can't be used to join 704 Collective.");
        setLoading(false);
        return;
      }
      if (!blockRes.ok) {
        toast.error(blockJson?.error || 'Unable to verify this email. Please try again.');
        setLoading(false);
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            full_name: `${firstName.trim()} ${lastName.trim()}`,
            phone: phone.trim(),
          },
          emailRedirectTo: signupRedirectTarget() === '/apply/business'
            ? `${window.location.origin}/auth/callback?source=business-apply`
            : `${window.location.origin}/auth/callback`,
          // Supabase verifies this token (captcha protection ON); do not pre-verify server-side.
          captchaToken: captchaToken || undefined,
        },
      });

      if (error) {
        // Captcha tokens are single-use — reset the widget so the user can retry.
        turnstileRef.current?.reset();
        setCaptchaToken('');
        if (error.message.toLowerCase().includes('already registered')) {
          toast.error('An account with this email already exists. Try logging in.');
        } else {
          toast.error(error.message);
        }
        return;
      }

      // Update profile with member info. Only the member-editable scalars are
      // written here; email / member_type / subscription_status are set by the
      // handle_new_user trigger and are blocked for member sessions by
      // profiles_guard_columns.
      if (data.user) {
        await supabase.from('profiles').upsert({
          id: data.user.id,
          full_name: `${firstName.trim()} ${lastName.trim()}`,
          phone: phone.trim(),
        });
        void sendSocialSignupConfirmationEmail();
        const touches = readSourceTouches();
        const attribution = readAttributionPayload();
        try {
          await supabase.functions.invoke('capture-prospect', {
            body: {
              email: email.trim(),
              full_name: fullName,
              phone: phone.trim(),
              user_id: data.user.id,
              heard_about: heard,
              heard_about_other: heard === 'other' ? heardOther.trim() : null,
              first_touch: touches.first,
              latest_touch: touches.latest,
              capture_context: 'signup',
              ...(attribution ? { utm: attribution } : {}),
            },
          });
        } catch (captureErr) {
          console.error('[signup] capture-prospect failed (non-blocking):', captureErr);
        }
      }

      setStep('verify');
    } catch (err) {
      toast.error('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // --- After email verified, show choice ---
  const handlePayNow = () => {
    router.push('/join/checkout');
  };

  const handlePayLater = async () => {
    setLoading(true);
    try {
      // Sign in to make sure session is active
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.push('/login');
        return;
      }
      router.push('/dashboard');
    } finally {
      setLoading(false);
    }
  };

  // Honest manual fallback on the verify screen: only advances if a real
  // confirmed session exists; otherwise tells the user it's not detected yet.
  const handleManualContinue = async () => {
    setChecking(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.email_confirmed_at) {
        const dest = signupRedirectTarget();
        if (dest) {
          router.push(dest);
          return;
        }
        setStep('choice');
      } else {
        toast.error('We haven\'t detected your confirmation yet. Click the link in the email we sent (in this browser), then try again.');
      }
    } finally {
      setChecking(false);
    }
  };

  // --- Verify screen ---
  if (step === 'verify') {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Nav />
        <MarketingPageRoot>
        <div className="flex-1 flex items-center justify-center px-4 py-16">
          <div className="w-full max-w-md text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto">
              <svg className="w-8 h-8 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
            </div>
            <div>
              <h1 className="text-2xl font-semibold text-foreground mb-2">Check your email</h1>
              <p className="text-muted-foreground text-sm leading-relaxed">
                We sent a confirmation link to <strong className="text-foreground">{email}</strong>.
                Click the link to verify your account. This page will continue automatically once you do.
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Waiting for you to confirm...</span>
            </div>

            <p className="text-xs text-muted-foreground">
              Didn't get it? Check your spam folder or{' '}
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={async () => {
                  await supabase.auth.resend({ type: 'signup', email });
                  toast.success('Confirmation email resent');
                }}
              >
                resend the email
              </button>
            </p>

            <Button
              variant="outline"
              className="w-full"
              onClick={handleManualContinue}
              disabled={checking}
            >
              {checking
                ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Checking...</>
                : "I've confirmed - continue"
              }
            </Button>
          </div>
        </div>
        </MarketingPageRoot>
      </div>
    );
  }

  // --- Choice screen ---
  if (step === 'choice') {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Nav />
        <MarketingPageRoot>
        <div className="flex-1 flex items-center justify-center px-4 py-16">
          <div className="w-full max-w-lg space-y-6">
            <div className="text-center">
              <h1 className="text-2xl font-semibold text-foreground mb-2">
                Welcome, {firstName}!
              </h1>
              <p className="text-muted-foreground text-sm">
                Your account is ready. How would you like to proceed?
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Pay now */}
              <button
                type="button"
                onClick={handlePayNow}
                className="group relative flex flex-col items-center gap-4 p-6 rounded-xl border-2 border-primary/40 bg-primary/5 hover:border-primary hover:bg-primary/10 transition-all text-left"
              >
                <div className="w-12 h-12 rounded-full bg-primary/20 flex items-center justify-center group-hover:bg-primary/30 transition-colors">
                  <Crown className="w-6 h-6 text-primary" />
                </div>
                <div className="text-center">
                  <p className="font-semibold text-foreground mb-1">{bfSaleActive ? `Join Now - $${BF_SALE.price}/mo` : SOCIAL_TIER.ctaLabel}</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Unlock free RSVPs, guest passes, member-only events, and full community access.
                  </p>
                </div>
                <span className="text-xs font-medium text-primary">Get instant access →</span>
              </button>

              {/* Pay later */}
              <button
                type="button"
                onClick={handlePayLater}
                disabled={loading}
                className="group flex flex-col items-center gap-4 p-6 rounded-xl border-2 border-border hover:border-border/80 bg-card hover:bg-accent/30 transition-all text-left"
              >
                <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center group-hover:bg-muted/80 transition-colors">
                  <Ticket className="w-6 h-6 text-muted-foreground" />
                </div>
                <div className="text-center">
                  <p className="font-semibold text-foreground mb-1">Browse for Now</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    You can view events and buy tickets, but won't have free RSVPs or member-only access until you subscribe.
                  </p>
                </div>
                {loading
                  ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
                  : <span className="text-xs text-muted-foreground">Continue without paying →</span>
                }
              </button>
            </div>

            <p className="text-center text-xs text-muted-foreground px-4">
              Not a member? You can still browse and buy tickets to public events.
              Member benefits include free RSVPs, +1 guest passes, member-only events,
              wellness days, and full community access.
            </p>
          </div>
        </div>
        </MarketingPageRoot>
      </div>
    );
  }

  // --- Step 1: Signup form ---
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <InAppBrowserBanner />
      {showPartnerBanner && (
        <div className="relative z-[60] border-b border-amber-200/50 bg-[#F3E9D2] text-[#3d3426] px-4 py-3 pr-12 text-center text-sm leading-snug">
          <p>
            Trying to join as a partner instead of a member? You&apos;re on the wrong page!{' '}
            <Link href="/partners" className="font-semibold text-[#8B6914] underline underline-offset-2 hover:text-[#6b5010]">
              Click here to join as a partner
            </Link>
          </p>
          <button
            type="button"
            aria-label="Dismiss banner"
            onClick={() => setShowPartnerBanner(false)}
            className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-md hover:bg-black/5 text-[#5c4f3a] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <Nav />
      <MarketingPageRoot>
      <div className="flex-1 flex items-center justify-center px-4 py-16">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center">
            <h1 className="text-2xl font-semibold text-foreground mb-2">Create your account</h1>
            <p className="text-muted-foreground text-sm">
              Join 704 Collective - Charlotte's members-only community.
            </p>
          </div>

          <form onSubmit={handleCreateAccount} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="firstName">First name</Label>
                <Input
                  id="firstName"
                  placeholder="First name"
                  value={firstName}
                  onChange={e => setFirstName(e.target.value)}
                  required
                  autoComplete="given-name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lastName">Last name</Label>
                <Input
                  id="lastName"
                  placeholder="Last name"
                  value={lastName}
                  onChange={e => setLastName(e.target.value)}
                  required
                  autoComplete="family-name"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="phone">Phone number</Label>
              <Input
                id="phone"
                type="tel"
                placeholder="704-555-0100"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                required
                autoComplete="tel"
              />
            </div>

            <HeardAboutField
              variant="signup"
              value={heard}
              other={heardOther}
              error={heardError}
              onChange={(next) => { setHeard(next); setHeardError(null); }}
              onOtherChange={(next) => { setHeardOther(next); setHeardError(null); }}
            />

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                placeholder="At least 8 characters"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                autoComplete="new-password"
                minLength={8}
              />
            </div>

            <TurnstileWidget
              ref={turnstileRef}
              className="flex justify-center"
              onSuccess={setCaptchaToken}
              onExpire={() => setCaptchaToken('')}
              onError={() => setCaptchaToken('')}
            />

            <Button
              type="submit"
              className="w-full"
              disabled={loading || (TURNSTILE_ENABLED && !captchaToken)}
            >
              {loading
                ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Creating account...</>
                : 'Create Account'
              }
            </Button>
          </form>

          <div className="text-center space-y-2">
            <p className="text-xs text-muted-foreground">
              Already have an account?{' '}
              <a href="/login" className="text-primary hover:underline">Sign in</a>
            </p>
            <p className="text-xs text-muted-foreground">
              Interested in Business membership?{' '}
              <a href="/business#apply" className="text-primary hover:underline">Apply here</a>
            </p>
          </div>
        </div>
      </div>
      </MarketingPageRoot>
    </div>
  );
}
