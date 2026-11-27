// Black Friday 2026 auto-coupon window.
// Instants are UTC. Blank env falls back to the built-in window.
// A bad ISO does not throw; the sale stays inactive.
// STRIPE_BF_COUPON_ID wins when set (develop and local use the test coupon).
// Otherwise checkout falls back to the live coupon id. The sale is active
// only inside the window; a coupon id is always available because of that fallback.

export const BF_START = "2026-11-26T04:59:00Z";
export const BF_END = "2026-12-01T04:59:00Z";

function readInstant(raw: string | undefined, fallback: string): number | null {
  const iso = (raw ?? "").trim();
  const chosen = iso || fallback;
  const parsed = Date.parse(chosen);
  if (Number.isNaN(parsed)) return null;
  return parsed;
}

const LIVE_BF_COUPON_ID = "6kqgg8fM";

export function bfCouponId(): string {
  const fromEnv = (Deno.env.get("STRIPE_BF_COUPON_ID") ?? "").trim();
  if (fromEnv) return fromEnv;
  return LIVE_BF_COUPON_ID;
}

/** Inclusive start, exclusive end. Requires a non-empty coupon id. */
export function isBfSaleActive(now = Date.now()): boolean {
  if (!bfCouponId()) return false;
  const start = readInstant(Deno.env.get("BF_SALE_START"), BF_START);
  const end = readInstant(Deno.env.get("BF_SALE_END"), BF_END);
  if (start === null || end === null || end <= start) return false;
  return now >= start && now < end;
}
