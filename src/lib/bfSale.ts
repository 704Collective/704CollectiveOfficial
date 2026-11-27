// Checkout coupon. STRIPE_BF_COUPON_ID wins when set (develop and local use
// the test coupon). Otherwise the live coupon id below is used.
// The window helpers are re-exported for server callers. Client pages import
// them from ./bfWindow so this live id is not sent to the browser.

export { BF_START, BF_END, BF_SALE, isBfSaleActive } from "./bfWindow";

const LIVE_BF_COUPON_ID = "6kqgg8fM";

/** Env coupon when set (test checkouts). Otherwise the live coupon id. */
export function bfCouponId(): string {
  const fromEnv = (process.env.STRIPE_BF_COUPON_ID ?? "").trim();
  if (fromEnv) return fromEnv;
  return LIVE_BF_COUPON_ID;
}
