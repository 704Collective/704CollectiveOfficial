'use client';

import { useEffect } from 'react';
import { FadeUp } from '@/components/Animations';
import { SOCIAL_TIER } from '@/lib/pricing';
import { BLINDERS_JOIN_HREF, PROMO_LANDING_KEY, promoLandingValue } from '@/lib/promoPages/blinders';

const FULL_PRICE = SOCIAL_TIER.monthlyPrice;
const GOLD = '#C6A664';

/* ─── Icons (stroke only) ─── */

const iconProps = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: GOLD,
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

function CalendarIcon() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function TicketIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1z" />
      <line x1="14" y1="5" x2="14" y2="8" />
      <line x1="14" y1="11" x2="14" y2="13" />
      <line x1="14" y1="16" x2="14" y2="19" />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg {...iconProps}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={GOLD} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

/* ─── Copy ─── */

const whatYouGet = [
  {
    icon: <CalendarIcon />,
    title: 'A real calendar',
    body: 'Events every week.',
  },
  {
    icon: <TicketIcon />,
    title: 'Everything included',
    body: 'No ticket fees, no surprise charges. One membership covers every 704 event.',
  },
  {
    icon: <PeopleIcon />,
    title: 'People worth meeting',
    body: 'Members who actually show up. Not a feed to scroll, a room to walk into.',
  },
];

const dealChecks = [
  `Then ${FULL_PRICE}/month, cancel anytime`,
  'Code BLINDERS is applied for you at checkout',
  'Instant access to the member portal and every upcoming event',
];

const questions = [
  {
    q: 'What happens after I join?',
    a: 'You get instant access to the member portal and the full event calendar. RSVP to anything coming up.',
  },
  {
    q: 'Is there a contract?',
    a: 'No. Month to month. Cancel anytime from your account.',
  },
  {
    q: 'Can I bring a friend?',
    a: 'Members can bring a guest to select events. Details inside the portal.',
  },
];

function JoinButton() {
  return (
    <a href={BLINDERS_JOIN_HREF} className="bl-cta" data-cta="blinders-join">
      Join for $35
    </a>
  );
}

/* ─── Page ─── */

export default function BlindersClient() {
  // Remembered so /payment-success can show the market welcome screen.
  useEffect(() => {
    try {
      window.localStorage.setItem(PROMO_LANDING_KEY, promoLandingValue());
    } catch {
      // Private mode or storage disabled. The page works without it.
    }
  }, []);

  return (
    <div className="bl-page">
      <header className="bl-topbar">
        <div className="bl-topbar-inner">
          <span className="bl-wordmark">704 COLLECTIVE</span>
          <span className="bl-pill">THIS WEEKEND ONLY</span>
        </div>
      </header>

      <main id="main-content">
        {/* ═══ HERO ═══ */}
        <section className="bl-hero" data-section="hero">
          <picture>
            <source media="(min-width: 768px)" srcSet="/promo/blinders/hero-desktop.jpg" width={1465} height={916} />
            <img
              className="bl-hero-img"
              src="/promo/blinders/hero-mobile.jpg"
              width={627}
              height={836}
              alt="704 Collective members at a group climbing night in Charlotte"
              fetchPriority="high"
              decoding="async"
            />
          </picture>
          <div className="bl-hero-shade" aria-hidden="true" />
          <div className="bl-hero-text">
            <div className="bl-col">
              <p className="bl-eyebrow">BLINDERS HOLIDAY MARKET x 704 COLLECTIVE</p>
              <h1 className="bl-h1">Your first month of Social for $35.</h1>
              <p className="bl-hero-p">
                Charlotte&apos;s members-only social club. One price, every event included. This weekend your first month is $35 instead of {FULL_PRICE}.
              </p>
              <JoinButton />
              <p className="bl-small bl-hero-small">Then {FULL_PRICE}/month. Cancel anytime. Offer ends Sunday 11:59 PM.</p>
            </div>
          </div>
        </section>

        {/* ═══ WHY JOIN ═══ */}
        <section className="bl-section" data-section="why-join">
          <div className="bl-col">
            <FadeUp>
              <p className="bl-eyebrow">WHY JOIN 704 COLLECTIVE?</p>
              <h2 className="bl-h2">Ten+ events a month. One price.</h2>
              <p className="bl-p">
                Looking for new friends in Charlotte? Or do you already have your people and just want more to do together? Either way, we handle the hard part: the planning. Every month we put 10+ events on the calendar, from dinners and game nights to sauna sessions, pickleball, hikes, and boat days.
              </p>
              <div className="bl-price-card">
                <p className="bl-price-label">704 Social</p>
                <p className="bl-price-amount">{FULL_PRICE}</p>
                <p className="bl-price-note">per month, every event included. $35 this weekend.</p>
              </div>
              <p className="bl-p bl-muted">Your membership is the ticket. Show up to as many as you want.</p>
            </FadeUp>
          </div>
        </section>

        {/* ═══ WHAT YOU GET ═══ */}
        <section className="bl-section bl-section-alt" data-section="what-you-get">
          <div className="bl-col">
            <FadeUp>
              <p className="bl-eyebrow">WHAT YOU GET</p>
              <div className="bl-cards">
                {whatYouGet.map((item) => (
                  <div key={item.title} className="bl-card">
                    <div className="bl-card-icon">{item.icon}</div>
                    <div>
                      <h3 className="bl-h3">{item.title}</h3>
                      <p className="bl-card-body">{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </FadeUp>
          </div>
        </section>

        {/* ═══ WHO WE ARE ═══ */}
        <section className="bl-section" data-section="who-we-are">
          <div className="bl-col">
            <FadeUp>
              <p className="bl-eyebrow">WHO WE ARE</p>
              <img
                className="bl-community-img"
                src="/promo/blinders/community.jpg"
                width={1421}
                height={1066}
                alt="704 Collective members at an Oktoberfest night"
                loading="lazy"
                decoding="async"
              />
              <p className="bl-p">
                704 Collective is run by three Charlotte locals who got tired of &quot;we should hang out sometime.&quot; We plan the nights, you just show up. The calendar is full, the group keeps growing, and the room keeps getting better.
              </p>
            </FadeUp>
          </div>
        </section>

        {/* ═══ DEAL BOX ═══ */}
        <section className="bl-section bl-section-alt" data-section="deal">
          <div className="bl-col">
            <FadeUp>
              <div id="join" className="bl-deal">
                <p className="bl-eyebrow">THE BLINDERS OFFER</p>
                <p className="bl-deal-price">
                  <span className="bl-deal-was">{FULL_PRICE}</span>
                  <span className="bl-deal-now">$35</span>
                  <span className="bl-deal-term">first month</span>
                </p>
                <ul className="bl-checks">
                  {dealChecks.map((line) => (
                    <li key={line}>
                      <span className="bl-check-icon"><CheckIcon /></span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <p className="bl-callout">
                  <strong>Joining at the market?</strong> Show a founder your welcome screen and your first drink is on us.
                </p>
                <JoinButton />
                <p className="bl-small bl-center">Offer ends Sunday, December 13 at 11:59 PM ET</p>
              </div>
            </FadeUp>
          </div>
        </section>

        {/* ═══ QUICK QUESTIONS ═══ */}
        <section className="bl-section" data-section="questions">
          <div className="bl-col">
            <FadeUp>
              <p className="bl-eyebrow">QUICK QUESTIONS</p>
              <div className="bl-questions">
                {questions.map((item) => (
                  <div key={item.q} className="bl-question">
                    <h3 className="bl-h3">{item.q}</h3>
                    <p className="bl-card-body">{item.a}</p>
                  </div>
                ))}
              </div>
            </FadeUp>
          </div>
        </section>
      </main>

      {/* ═══ FOOTER ═══ */}
      <footer className="bl-footer" data-section="footer">
        <div className="bl-col bl-center">
          <JoinButton />
          <p className="bl-small">
            Offer valid through Sunday, December 13, 2026, 11:59 PM ET. First month $35, then {FULL_PRICE}/month. New members only.
          </p>
          <p className="bl-site">704COLLECTIVE.COM</p>
        </div>
      </footer>

      <style>{`
        .bl-page { background: #000000; color: #FFFFFF; min-height: 100dvh; }
        .bl-page *, .bl-page *::before, .bl-page *::after { box-sizing: border-box; }
        :where(.bl-page) :where(p, h1, h2, h3, ul) { margin: 0; }

        .bl-col { width: 100%; max-width: 480px; margin: 0 auto; padding: 0 20px; }
        .bl-center { text-align: center; }

        .bl-topbar { background: #000000; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .bl-topbar-inner { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 52px; max-width: 1120px; margin: 0 auto; padding: 0 20px; }
        .bl-wordmark { font-size: 13px; font-weight: 800; letter-spacing: 0.18em; color: #FFFFFF; white-space: nowrap; }
        .bl-pill { font-size: 10px; font-weight: 700; letter-spacing: 0.12em; color: #000000; background: ${GOLD}; border-radius: 999px; padding: 6px 12px; white-space: nowrap; }

        .bl-hero { position: relative; height: 560px; overflow: hidden; background: #1A1A1A; }
        .bl-hero-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }
        .bl-hero-shade { position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0) 38%, rgba(0,0,0,0.72) 68%, rgba(0,0,0,0.92) 100%); }
        .bl-hero-text { position: absolute; left: 0; right: 0; bottom: 0; padding-bottom: 28px; }

        .bl-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.16em; line-height: 1.5; color: ${GOLD}; margin-bottom: 12px; }
        .bl-hero .bl-eyebrow { text-shadow: 0 1px 2px rgba(0,0,0,0.95), 0 0 14px rgba(0,0,0,0.85); }
        .bl-h1 { font-size: 38px; font-weight: 800; line-height: 1.08; letter-spacing: -0.02em; color: #FFFFFF; text-shadow: 0 1px 2px rgba(0,0,0,0.6), 0 2px 18px rgba(0,0,0,0.7); margin-bottom: 12px; }
        .bl-hero-p { font-size: 16px; line-height: 1.5; color: rgba(255,255,255,0.88); text-shadow: 0 1px 10px rgba(0,0,0,0.5); margin-bottom: 20px; }
        .bl-hero-small { margin-top: 12px; }

        .bl-cta { display: block; width: 100%; text-align: center; background: #FFFFFF; color: #000000; font-size: 16px; font-weight: 700; letter-spacing: 0.01em; line-height: 1.2; padding: 16px 28px; border-radius: 999px; text-decoration: none; transition: transform 200ms ease, box-shadow 200ms ease; }
        .bl-cta:hover { transform: translateY(-2px); box-shadow: 0 4px 20px rgba(255,255,255,0.14); }
        .bl-cta:focus-visible { outline: 2px solid ${GOLD}; outline-offset: 3px; }

        .bl-small { font-size: 12px; line-height: 1.5; color: rgba(255,255,255,0.6); text-wrap: balance; }
        .bl-h1, .bl-h2 { text-wrap: balance; }

        .bl-section { padding: 56px 0; background: #000000; }
        .bl-section-alt { background: #1A1A1A; }
        .bl-h2 { font-size: 28px; font-weight: 800; line-height: 1.15; letter-spacing: -0.02em; color: #FFFFFF; margin-bottom: 16px; }
        .bl-h3 { font-size: 16px; font-weight: 700; line-height: 1.35; color: #FFFFFF; margin-bottom: 6px; }
        .bl-p { font-size: 16px; line-height: 1.65; color: rgba(255,255,255,0.78); }
        .bl-muted { color: rgba(255,255,255,0.5); }

        .bl-price-card { background: #111111; border: 1px solid ${GOLD}; border-radius: 16px; padding: 20px; margin: 28px 0 20px; }
        .bl-price-label { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; line-height: 1.35; color: ${GOLD}; }
        .bl-price-amount { font-size: 36px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; color: #FFFFFF; margin: 8px 0; }
        .bl-price-note { font-size: 14px; line-height: 1.45; color: rgba(255,255,255,0.75); }

        .bl-cards { display: grid; gap: 12px; margin-top: 8px; }
        .bl-card { display: flex; gap: 16px; align-items: flex-start; background: #000000; border: 1px solid #2E2E2E; border-radius: 16px; padding: 20px 18px; }
        .bl-card-icon { flex-shrink: 0; width: 44px; height: 44px; border-radius: 12px; display: flex; align-items: center; justify-content: center; background: rgba(198,166,100,0.1); border: 1px solid rgba(198,166,100,0.25); }
        .bl-card-body { font-size: 15px; line-height: 1.55; color: rgba(255,255,255,0.65); }

        .bl-community-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 16px; background: #1A1A1A; margin: 4px 0 24px; }

        .bl-deal { background: #111111; border: 1px solid ${GOLD}; border-radius: 20px; padding: 28px 20px; scroll-margin-top: 16px; }
        .bl-deal-price { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 12px; margin: 4px 0 20px; }
        .bl-deal-was { font-size: 22px; font-weight: 700; color: rgba(255,255,255,0.45); text-decoration: line-through; }
        .bl-deal-now { font-size: 48px; font-weight: 800; line-height: 1; letter-spacing: -0.02em; color: #FFFFFF; }
        .bl-deal-term { font-size: 15px; color: rgba(255,255,255,0.65); }
        .bl-checks { list-style: none; padding: 0; display: grid; gap: 12px; margin-bottom: 20px; }
        .bl-checks li { display: flex; gap: 10px; align-items: flex-start; font-size: 15px; line-height: 1.45; color: rgba(255,255,255,0.85); }
        .bl-check-icon { flex-shrink: 0; display: inline-flex; margin-top: 2px; }
        .bl-callout { background: #1a160c; border: 1px solid rgba(198,166,100,0.35); border-radius: 12px; padding: 14px 16px; font-size: 14px; line-height: 1.5; color: rgba(255,255,255,0.8); margin-bottom: 20px; }
        .bl-callout strong { color: ${GOLD}; font-weight: 700; }
        .bl-deal .bl-small { margin-top: 12px; }

        .bl-questions { margin-top: 4px; border-bottom: 1px solid rgba(255,255,255,0.1); }
        .bl-question { padding: 20px 0; border-top: 1px solid rgba(255,255,255,0.1); }

        .bl-footer { background: #000000; border-top: 1px solid rgba(255,255,255,0.08); padding: 40px 0 48px; }
        .bl-footer .bl-small { margin-top: 16px; }
        .bl-site { font-size: 11px; font-weight: 700; letter-spacing: 0.22em; color: rgba(255,255,255,0.4); margin-top: 28px; }

        @media (min-width: 768px) {
          .bl-col { max-width: 640px; }
          .bl-topbar-inner { height: 60px; padding: 0 32px; }
          .bl-wordmark { font-size: 14px; }
          .bl-pill { font-size: 11px; padding: 7px 14px; }
          .bl-hero { height: 640px; }
          .bl-hero-text { padding-bottom: 48px; }
          .bl-h1 { font-size: 52px; }
          .bl-hero-p { font-size: 18px; max-width: 520px; }
          .bl-hero .bl-cta { display: inline-block; width: auto; min-width: 260px; }
          .bl-section { padding: 80px 0; }
          .bl-h2 { font-size: 36px; }
          .bl-price-card { padding: 24px; }
          .bl-price-label { font-size: 13px; }
          .bl-price-amount { font-size: 44px; }
          .bl-card { padding: 24px; }
          .bl-deal { padding: 36px 32px; }
        }
      `}</style>
    </div>
  );
}
