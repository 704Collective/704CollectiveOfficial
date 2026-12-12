// Blinders Holiday Market promo page (/blinders).
// The page is live until BLINDERS_END, then redirects to /social.
// Client-safe: no secrets, no env. Stripe enforces the code's own expiry.

/** Sunday Dec 13 2026, 11:59 PM America/New_York (EST, UTC-5). */
export const BLINDERS_END = '2026-12-14T04:59:00Z';

/** No start gate. End is exclusive. */
export function isBlindersLive(now: number = Date.now()): boolean {
  return now < Date.parse(BLINDERS_END);
}

export const BLINDERS_SLUG = 'blinders';
export const BLINDERS_JOIN_HREF = '/join?plan=social&code=BLINDERS';

/** Written by the landing page, read once by /payment-success. */
export const PROMO_LANDING_KEY = '704_promo_landing';
const PROMO_LANDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function promoLandingValue(now: number = Date.now()): string {
  return JSON.stringify({ slug: BLINDERS_SLUG, at: now });
}

/** True when the stored value is this page's marker. Says nothing about age. */
export function isBlindersLanding(raw: string | null | undefined): boolean {
  return parseLanding(raw)?.slug === BLINDERS_SLUG;
}

/** True when the visitor landed on /blinders within the last 7 days. */
export function isRecentBlindersLanding(raw: string | null | undefined, now: number = Date.now()): boolean {
  const parsed = parseLanding(raw);
  if (!parsed || parsed.slug !== BLINDERS_SLUG) return false;
  if (typeof parsed.at !== 'number' || !Number.isFinite(parsed.at)) return false;
  const age = now - parsed.at;
  return age >= 0 && age <= PROMO_LANDING_MAX_AGE_MS;
}

function parseLanding(raw: string | null | undefined): { slug?: unknown; at?: unknown } | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as { slug?: unknown; at?: unknown };
  } catch {
    return null;
  }
}
