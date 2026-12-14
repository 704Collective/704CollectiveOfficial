import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { NetworkCategory, NetworkListing } from '@/lib/network/queries';
import { HubNav } from './HubNav';
import { HubFooter, MembershipInvite, TheRoom, VettedGrid } from './HubSections';

const cat = (id: string, label: string, sort_order: number): NetworkCategory => ({ id, hub: 'nest', slug: id, label, sort_order });
const listing = (kind: 'seat' | 'spotlight', category_id: string, company_name: string): NetworkListing => ({
  id: `${kind}-${category_id}`, kind, hub: 'nest', category_id, owner_profile_id: null, company_name, slug: company_name.toLowerCase().replace(/\s+/g, '-'),
  hook: null, description: null, neighborhood: null, website_url: null, instagram_url: null, phone: null, logo_url: null, photo_urls: null,
  status: 'live', verified_at: null, next_review_at: null, review_score: null, created_at: '2026-01-01T00:00:00Z',
});

const MOVERS = cat('cat-movers', 'Movers', 10);
const REAL_ESTATE = cat('cat-real-estate', 'Real estate', 20);
const cats = [MOVERS, REAL_ESTATE];

const room = (listings: NetworkListing[]) => renderToStaticMarkup(createElement(TheRoom, { cats, listings }));
const cards = (html: string) => [...html.matchAll(/data-card="([a-z-]+)"/g)].map((m) => m[1]);

describe('TheRoom', () => {
  it('renders one card for a category with a live seat', () => {
    const html = room([listing('seat', MOVERS.id, 'Drill Movers'), listing('seat', REAL_ESTATE.id, 'Queen City Homes')]);
    expect(cards(html)).toEqual(['seat', 'seat']);
    expect(html).toContain('Drill Movers');
    expect(html).toContain('Queen City Homes');
  });

  it('renders no card, label or invitation for an active category with no live seat', () => {
    const html = room([listing('seat', MOVERS.id, 'Drill Movers')]);
    expect(cards(html)).toEqual(['seat']);
    expect(html).toContain('Movers');
    expect(html).not.toContain('Real estate');
    expect(html).not.toMatch(/open-seat|seat is open|claim/i);
    expect(html).not.toContain('/get-listed');
  });

  it('does not count a spotlight as holding the seat', () => {
    const html = room([listing('seat', MOVERS.id, 'Drill Movers'), listing('spotlight', REAL_ESTATE.id, 'Spotlight Realty')]);
    expect(cards(html)).toEqual(['seat']);
    expect(html).not.toContain('Spotlight Realty');
  });

  it('renders nothing at all when the hub has no live seat', () => {
    expect(room([])).toBe('');
    expect(room([listing('spotlight', REAL_ESTATE.id, 'Spotlight Realty')])).toBe('');
  });
});

describe('MembershipInvite', () => {
  const html = renderToStaticMarkup(createElement(MembershipInvite));

  it('invites a business to apply for membership', () => {
    expect(html).toContain('<span class="nw-eyebrow">Business membership</span>');
    expect(html).not.toMatch(/get listed/i);
    expect(html).toContain('Want to be in the room?');
    expect(html).toContain('704 business membership is by application. Every business on this page was vetted before it was listed.');
    expect(html).toContain('<a class="nw-btn light" href="/apply/business">Apply for business membership</a>');
  });

  it('carries no seat, category or pricing pitch', () => {
    expect(html).not.toMatch(/seat|categor|exclusive|pric|\$|rate locked|\/get-listed/i);
  });
});

describe('hub nav and footer', () => {
  const nav = renderToStaticMarkup(createElement(HubNav, { current: 'nest' }));
  const footer = renderToStaticMarkup(createElement(HubFooter));

  it('link "Apply" straight to the business membership application', () => {
    expect(nav).toContain('<a href="/apply/business">Apply</a>');
    expect(footer).toContain('<a href="/apply/business">Apply</a>');
  });

  it('no longer mention or link to /get-listed', () => {
    for (const html of [nav, footer]) {
      expect(html).not.toMatch(/get listed/i);
      expect(html).not.toContain('/get-listed');
    }
  });
});

describe('VettedGrid', () => {
  const grid = (listings: NetworkListing[]) => renderToStaticMarkup(createElement(VettedGrid, { cats, listings }));

  it('still renders spotlight listings, one card each', () => {
    const html = grid([listing('seat', MOVERS.id, 'Drill Movers'), listing('spotlight', REAL_ESTATE.id, 'Spotlight Realty')]);
    expect(cards(html)).toEqual(['vetted']);
    expect(html).toContain('padding-top:0');
  });

  it('keeps its own top padding when there is no room above it', () => {
    const html = grid([listing('spotlight', REAL_ESTATE.id, 'Spotlight Realty')]);
    expect(cards(html)).toEqual(['vetted']);
    expect(html).not.toContain('padding-top');
  });
});
