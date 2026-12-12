'use client';

import { Suspense } from 'react';
import { useAuth } from '@/hooks/useAuth';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Check, Calendar, ArrowRight, Loader2, Mail, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Skeleton } from '@/components/ui/skeleton';
import { MarketingPageRoot } from '@/components/MarketingPageRoot';
import { trackPurchase } from '@/components/MetaPixel';
import { PROMO_LANDING_KEY, isBlindersLanding, isRecentBlindersLanding } from '@/lib/promoPages/blinders';

/** Shown once to people who joined from the /blinders market page. */
function BlindersWelcomeCard() {
  return (
    <div
      data-testid="blinders-welcome-card"
      style={{
        backgroundColor: '#111111',
        border: '1px solid #C6A664',
        borderRadius: '16px',
        padding: '24px 20px',
        textAlign: 'center',
      }}
    >
      <p style={{ fontSize: '0.6875rem', fontWeight: 700, letterSpacing: '0.16em', color: '#C6A664', margin: '0 0 10px' }}>
        YOUR WELCOME SCREEN
      </p>
      <h2 style={{ fontSize: '1.5rem', fontWeight: 800, lineHeight: 1.2, color: '#FFFFFF', margin: '0 0 10px', textWrap: 'balance' }}>
        You&apos;re in. First drink&apos;s on us.
      </h2>
      <p style={{ fontSize: '0.9375rem', lineHeight: 1.55, color: 'rgba(255,255,255,0.75)', margin: 0 }}>
        Show this screen to Adam, Timi, or Gabbi at the market and they&apos;ll get you a drink coupon.
      </p>
    </div>
  );
}

export default function PaymentSuccessPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-screen"><Skeleton className="h-8 w-48" /></div>}>
      <PaymentSuccess />
    </Suspense>
  );
}

function PaymentSuccess() {
  const searchParams = useSearchParams();
  const { user } = useAuth();
  usePageTitle('Payment Successful');
  const [isProcessing, setIsProcessing] = useState(true);
  const [verified, setVerified] = useState(false);
  const [closedNotice, setClosedNotice] = useState<string | null>(null);

  const sessionId = searchParams.get('session_id');
  const eventId = searchParams.get('event_id');
  const isTicketPurchase = !!eventId;
  const [showBlindersWelcome, setShowBlindersWelcome] = useState(false);

  // Membership confirmations only. The /blinders marker is read once and then
  // cleared, so a reload (or anyone who never saw that page) gets no card.
  useEffect(() => {
    if (!sessionId || eventId) return;
    try {
      const raw = window.localStorage.getItem(PROMO_LANDING_KEY);
      if (!isBlindersLanding(raw)) return;
      if (isRecentBlindersLanding(raw)) setShowBlindersWelcome(true);
      window.localStorage.removeItem(PROMO_LANDING_KEY);
    } catch {
      // Storage unavailable: no card, nothing else changes.
    }
  }, [sessionId, eventId]);

  useEffect(() => {
    if (!sessionId) {
      setIsProcessing(false);
      return;
    }

    const processPayment = async () => {
      try {
        if (eventId) {
          const { data, error } = await supabase.functions.invoke('verify-ticket-payment', {
            body: { session_id: sessionId, event_id: eventId },
          });
          if (!error && data?.code === 'EVENT_CANCELLED') {
            // Event cancelled/moved after checkout started: payment recorded, no seat, refund in progress.
            setClosedNotice(String(data.error || 'This event was cancelled after your checkout started. We have been notified and will refund this payment.'));
          } else if (!error && !data?.error) {
            setVerified(true);
          } else {
            console.error('Ticket verification failed:', error || data?.error);
          }
        } else {
          // Membership: the page always shows success (the webhook is the
          // authority). The verify call only supplies the promo-adjusted amount
          // for the deduped Meta Purchase event; any failure leaves the page as is.
          const [{ data }] = await Promise.all([
            supabase.functions
              .invoke('verify-checkout-session', { body: { session_id: sessionId } })
              .catch(() => ({ data: null })),
            new Promise((resolve) => setTimeout(resolve, 2000)),
          ]);
          const v = data as { paid?: boolean; amount_total?: number | null; currency?: string } | null;
          if (v?.paid && typeof v.amount_total === 'number') {
            trackPurchase({ value: v.amount_total / 100, currency: v.currency ?? 'usd', eventId: sessionId });
          }
          setVerified(true);
        }
      } catch (err) {
        console.error('Error processing payment:', err);
      } finally {
        setIsProcessing(false);
      }
    };

    processPayment();
  }, [sessionId, eventId]);

  if (!isProcessing && !verified) {
    return (
      <div className="min-h-screen bg-background">
        <header className="sticky top-0 z-50 w-full border-b border-border bg-background/80 backdrop-blur-lg">
          <div className="container flex h-16 items-center">
            <Link href="/" className="flex items-center gap-2">
              <img src="/logo-dark.svg" alt="704 Collective" height={36} width={36} className="h-9 w-auto" />
              <span className="text-foreground text-lg font-medium">Social</span>
            </Link>
          </div>
        </header>
        <main id="main-content" className="w-full py-20">
          <MarketingPageRoot>
          <div className="max-w-md mx-auto text-center space-y-8" style={{ margin: '0 auto', padding: '0 24px' }}>
            <div className="w-20 h-20 rounded-full bg-destructive/10 flex items-center justify-center mx-auto">
              <XCircle className="w-10 h-10 text-destructive" />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-bold">{closedNotice ? 'Event No Longer Available' : 'Payment Not Verified'}</h1>
              <p className="text-muted-foreground" data-testid={closedNotice ? 'payment-event-closed' : undefined}>
                {closedNotice ?? "We couldn't verify your payment. If you completed a purchase, please check your email for confirmation or contact support."}
              </p>
            </div>
            <Button className="w-full" asChild>
              <Link href="/">
                Return to Homepage
                <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
          </div>
          </MarketingPageRoot>
        </main>
      </div>
    );
  }

  if (isProcessing) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center space-y-4">
          <Loader2 className="w-12 h-12 animate-spin mx-auto text-primary" />
          <p className="text-muted-foreground">
            {isTicketPurchase ? 'Processing your payment...' : 'Setting up your account...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 w-full border-b border-border bg-background/80 backdrop-blur-lg">
        <div className="container flex h-16 items-center">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo-dark.svg" alt="704 Collective" height={36} width={36} className="h-9 w-auto" />
            <span className="text-foreground text-lg font-medium">Social</span>
          </Link>
        </div>
      </header>

      <main id="main-content" className="w-full py-20">
        <MarketingPageRoot>
        <div className="max-w-md mx-auto text-center space-y-8" style={{ margin: '0 auto', padding: '0 24px' }}>
          {showBlindersWelcome && !isTicketPurchase && <BlindersWelcomeCard />}

          <div className="w-20 h-20 rounded-full bg-green-500/10 flex items-center justify-center mx-auto">
            <Check className="w-10 h-10 text-green-500" />
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl font-bold">Payment Successful!</h1>
            <p className="text-muted-foreground">
              {isTicketPurchase
                ? "Your ticket has been confirmed. We'll see you at the event!"
                : "Welcome to 704 Collective! Your membership is now active."
              }
            </p>
          </div>

          <div className="card-elevated p-6 text-left space-y-4">
            <h2 className="font-semibold">What's next?</h2>
            <ul className="space-y-3 text-sm text-muted-foreground">
              {isTicketPurchase ? (
                <>
                  <li className="flex items-start gap-3">
                    <Check className="w-4 h-4 text-green-500 mt-0.5 shrink-0" />
                    <span>Your ticket confirmation has been sent to your email</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <Calendar className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                    <span>Add the event to your calendar so you don't forget</span>
                  </li>
                </>
              ) : (
                <>
                  <li className="flex items-start gap-3">
                    <Mail className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                    <span>Check your email - click the confirmation link to get instant access to your dashboard</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <Check className="w-4 h-4 text-green-500 mt-0.5 shrink-0" />
                    <span>Free RSVP to all upcoming events</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <Check className="w-4 h-4 text-green-500 mt-0.5 shrink-0" />
                    <span>Access to your digital membership card</span>
                  </li>
                  <li className="flex items-start gap-3">
                    <Calendar className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                    <span>Subscribe to our calendar to never miss an event</span>
                  </li>
                </>
              )}
            </ul>
          </div>

          <div className="space-y-3">
            {isTicketPurchase ? (
              <>
                <Button className="w-full" asChild>
                  <Link href={`/events/${eventId}`}>
                    View Event Details
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
                <Button variant="outline" className="w-full" asChild>
                  <Link href="/events">Browse More Events</Link>
                </Button>
              </>
            ) : user ? (
              <>
                <Button className="w-full" asChild>
                  <Link href="/dashboard">
                    Go to Dashboard
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
                <Button variant="outline" className="w-full" asChild>
                  <Link href="/dashboard/events">Browse Events</Link>
                </Button>
              </>
            ) : (
              <div style={{
                backgroundColor: 'rgba(198,166,100,0.08)',
                border: '1px solid rgba(198,166,100,0.25)',
                borderRadius: '12px',
                padding: '16px',
                textAlign: 'left',
              }}>
                <p style={{ fontSize: '0.875rem', color: '#C6A664', fontWeight: 600, margin: '0 0 4px' }}>
                  📧 Check your email
                </p>
                <p style={{ fontSize: '0.8125rem', color: 'rgba(255,255,255,0.5)', margin: 0, lineHeight: 1.5 }}>
                  We sent you a confirmation link. Click it to verify your email and you&apos;ll be automatically signed in and taken to your dashboard.
                </p>
              </div>
            )}
          </div>
        </div>
        </MarketingPageRoot>
      </main>
    </div>
  );
}