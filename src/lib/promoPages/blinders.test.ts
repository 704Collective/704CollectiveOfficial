import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BLINDERS_END,
  isBlindersLanding,
  isBlindersLive,
  isRecentBlindersLanding,
  promoLandingValue,
} from './blinders';

const END = Date.parse(BLINDERS_END);
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

describe('isBlindersLive', () => {
  it('ends Sunday Dec 13 2026 at 11:59 PM Eastern', () => {
    expect(BLINDERS_END).toBe('2026-12-14T04:59:00Z');
    const eastern = new Date(END).toLocaleString('en-US', { timeZone: 'America/New_York' });
    expect(eastern).toBe('12/13/2026, 11:59:00 PM');
  });

  it('is live one minute before the end', () => {
    expect(isBlindersLive(END - MINUTE)).toBe(true);
  });

  it('is not live at the end (exclusive)', () => {
    expect(isBlindersLive(END)).toBe(false);
  });

  it('is not live after the end', () => {
    expect(isBlindersLive(END + MINUTE)).toBe(false);
  });

  it('has no start gate', () => {
    expect(isBlindersLive(Date.parse('2026-01-01T00:00:00Z'))).toBe(true);
  });
});

describe('promo landing marker', () => {
  const now = Date.parse('2026-12-12T18:00:00Z');

  it('round-trips the value the landing page writes', () => {
    const raw = promoLandingValue(now);
    expect(JSON.parse(raw)).toEqual({ slug: 'blinders', at: now });
    expect(isRecentBlindersLanding(raw, now + MINUTE)).toBe(true);
  });

  it('accepts a landing just inside 7 days and rejects one past it', () => {
    const raw = promoLandingValue(now);
    expect(isRecentBlindersLanding(raw, now + 7 * DAY)).toBe(true);
    expect(isRecentBlindersLanding(raw, now + 7 * DAY + 1)).toBe(false);
    expect(isBlindersLanding(raw)).toBe(true);
  });

  it('rejects another slug, a missing key and junk', () => {
    expect(isRecentBlindersLanding(JSON.stringify({ slug: 'other', at: now }), now)).toBe(false);
    expect(isBlindersLanding(JSON.stringify({ slug: 'other', at: now }))).toBe(false);
    expect(isRecentBlindersLanding(null, now)).toBe(false);
    expect(isRecentBlindersLanding('', now)).toBe(false);
    expect(isRecentBlindersLanding('not json', now)).toBe(false);
    expect(isRecentBlindersLanding('"blinders"', now)).toBe(false);
    expect(isRecentBlindersLanding(JSON.stringify({ slug: 'blinders' }), now)).toBe(false);
    expect(isRecentBlindersLanding(JSON.stringify({ slug: 'blinders', at: 'yesterday' }), now)).toBe(false);
    expect(isRecentBlindersLanding(JSON.stringify({ slug: 'blinders', at: now + DAY }), now)).toBe(false);
  });
});

// The route itself, with the clock mocked rather than the constant edited.
describe('/blinders route', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.doUnmock('next/navigation');
    vi.doUnmock('@/app/blinders/BlindersClient');
  });

  async function loadPage(nowMs: number) {
    vi.useFakeTimers();
    vi.setSystemTime(nowMs);
    const redirect = vi.fn((to: string) => {
      // next/navigation redirect() never returns; it throws to stop rendering.
      throw new Error(`REDIRECT:${to}`);
    });
    vi.doMock('next/navigation', () => ({ redirect }));
    vi.doMock('@/app/blinders/BlindersClient', () => ({ default: () => null }));
    const mod = await import('@/app/blinders/page');
    return { mod, redirect };
  }

  it('redirects to /social once the window has closed', async () => {
    const { mod, redirect } = await loadPage(END + MINUTE);
    expect(() => mod.default()).toThrow('REDIRECT:/social');
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/social');
  });

  it('redirects at the exact end instant', async () => {
    const { mod, redirect } = await loadPage(END);
    expect(() => mod.default()).toThrow('REDIRECT:/social');
    expect(redirect).toHaveBeenCalledWith('/social');
  });

  it('renders without redirecting one minute before the end', async () => {
    const { mod, redirect } = await loadPage(END - MINUTE);
    expect(mod.default()).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('is rendered per request and kept out of search', async () => {
    const { mod } = await loadPage(END - MINUTE);
    expect(mod.dynamic).toBe('force-dynamic');
    expect(mod.metadata.robots).toEqual({ index: false, follow: false });
    expect(mod.metadata.alternates?.canonical).toBe('https://704collective.com/blinders');
  });
});
