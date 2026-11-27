// Black Friday 2026 display window. No coupon id in this module:
// public pages import it, and the live coupon id must not ship to the browser.
// Server reads BF_SALE_START / BF_SALE_END. The browser reads the NEXT_PUBLIC_
// pair. Blank values fall back to the built-in UTC instants.

export const BF_START = '2026-11-26T04:59:00Z';
export const BF_END = '2026-12-01T04:59:00Z';

export const BF_SALE = { price: 29, months: 3, thenPrice: 49 } as const;

function readInstant(raw: string | undefined, fallback: string): number | null {
  const iso = (raw ?? '').trim();
  const chosen = iso || fallback;
  const parsed = Date.parse(chosen);
  if (Number.isNaN(parsed)) return null;
  return parsed;
}

function windowBounds(): { start: number | null; end: number | null } {
  const onServer = typeof window === 'undefined';
  const startRaw = onServer ? process.env.BF_SALE_START : process.env.NEXT_PUBLIC_BF_SALE_START;
  const endRaw = onServer ? process.env.BF_SALE_END : process.env.NEXT_PUBLIC_BF_SALE_END;
  return {
    start: readInstant(startRaw, BF_START),
    end: readInstant(endRaw, BF_END),
  };
}

/** Inclusive start, exclusive end. */
export function isBfSaleActive(now = Date.now()): boolean {
  const { start, end } = windowBounds();
  if (start === null || end === null || end <= start) return false;
  return now >= start && now < end;
}
