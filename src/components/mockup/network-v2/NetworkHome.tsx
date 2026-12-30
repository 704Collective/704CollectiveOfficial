'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { HUB_ACCENTS, HUB_COPY, type HubSlug } from '@/lib/network/hubs';
import { MOCK_VIEWER_PERSON_ID } from '@/lib/mockup/networkV2/access';
import { businessesForPerson, listingsForBusiness, MOCK_LISTINGS, MOCK_PEOPLE } from '@/lib/mockup/networkV2/fixtures';
import type { MockBusiness, MockListing, MockPerson } from '@/lib/mockup/networkV2/types';
import { preloadMockImages } from '@/lib/mockup/networkV2/imageCache';
import { IntroSheet } from './IntroSheet';
import { MockPhoto } from './MockPhoto';
import { useMockRole } from './MockupShell';

type Tab = 'all' | HubSlug;
type Pane = 'people' | 'businesses';

const MOCK_HUB_TABS: HubSlug[] = ['nest', 'foundry', 'experience', 'reset'];
const SAMPLE_NOTE = 'Titles, ask-me-about lines and bios are sample text for this mockup.';

function shuffle<T>(items: T[]): T[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function sortPeople(people: MockPerson[]): MockPerson[] {
  const founders = people.filter((p) => p.founder);
  const rest = shuffle(people.filter((p) => !p.founder));
  return [...founders, ...rest];
}

let visitOrder: string[] | null = null;

function defaultPeopleOrder(people: MockPerson[]): MockPerson[] {
  return [...people.filter((person) => person.founder), ...people.filter((person) => !person.founder)];
}

function orderPeople(people: MockPerson[]): MockPerson[] {
  if (!visitOrder) return defaultPeopleOrder(people);
  const rank = new Map(visitOrder.map((id, index) => [id, index]));
  return [...people].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
}

function hubLabel(hub: HubSlug): string {
  return HUB_COPY[hub].name.replace('The ', '');
}

function uniqueBusinessesForAll(listings: MockListing[]): { listing: MockListing; hubs: HubSlug[] }[] {
  const seen = new Set<string>();
  const cards: { listing: MockListing; hubs: HubSlug[] }[] = [];
  for (const listing of listings) {
    if (seen.has(listing.businessId)) continue;
    seen.add(listing.businessId);
    const hubs = MOCK_HUB_TABS.filter((hub) => listingsForBusiness(listing.businessId).some((item) => item.hub === hub));
    cards.push({ listing, hubs });
  }
  return cards;
}

export function NetworkHome() {
  const role = useMockRole();
  const params = useSearchParams();
  const as = params.get('as') ?? role;
  const [tab, setTab] = useState<Tab>('all');
  const [pane, setPane] = useState<Pane>('people');
  const [people, setPeople] = useState<MockPerson[]>(() => defaultPeopleOrder(MOCK_PEOPLE));
  const [intro, setIntro] = useState<{ kind: 'person' | 'business'; name: string } | null>(null);

  const visiblePeople = useMemo(
    () => MOCK_PEOPLE.filter((p) => tab === 'all' || p.hubs.includes(tab)),
    [tab],
  );
  const visibleListings = useMemo(
    () => MOCK_LISTINGS.filter((l) => tab === 'all' || l.hub === tab),
    [tab],
  );
  const allBusinessCards = useMemo(() => uniqueBusinessesForAll(visibleListings), [visibleListings]);

  useEffect(() => {
    preloadMockImages();
  }, []);

  useLayoutEffect(() => {
    if (!visitOrder) visitOrder = sortPeople(MOCK_PEOPLE).map((person) => person.id);
    setPeople(orderPeople(visiblePeople));
  }, [visiblePeople]);

  const q = `as=${as}`;

  return (
    <section className="space-y-5" data-testid="network-home">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">The Network</h1>
        <p className="mt-1 text-sm text-white/55">People and businesses in the four hubs.</p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Hubs" data-testid="hub-tabs">
        {([['all', 'All'] as const, ...MOCK_HUB_TABS.map((h) => [h, hubLabel(h)] as const)]).map(([key, label]) => {
          const active = tab === key;
          const soft = key === 'all' ? '#C6A664' : HUB_ACCENTS[key].soft;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`hub-tab-${key}`}
              onClick={() => setTab(key)}
              className={`rounded-full border px-4 py-2 text-sm font-semibold ${active ? 'text-black' : 'text-white/70'}`}
              style={active ? { backgroundColor: soft, borderColor: soft } : { borderColor: `${soft}55` }}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="flex gap-2" data-testid="people-business-toggle">
        <button
          type="button"
          data-testid="toggle-people"
          onClick={() => setPane('people')}
          className={`rounded-full px-4 py-2 text-sm font-semibold ${pane === 'people' ? 'bg-[#C6A664] text-black' : 'border border-white/15 text-white/70'}`}
        >
          People
        </button>
        <button
          type="button"
          data-testid="toggle-businesses"
          onClick={() => setPane('businesses')}
          className={`rounded-full px-4 py-2 text-sm font-semibold ${pane === 'businesses' ? 'bg-[#C6A664] text-black' : 'border border-white/15 text-white/70'}`}
        >
          Businesses
        </button>
      </div>

      {pane === 'people' ? (
        <p className="text-xs text-white/40" data-testid="people-sample-note">
          {SAMPLE_NOTE}
        </p>
      ) : null}

      <ul
        className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 ${pane === 'people' ? '' : 'hidden'}`}
        data-testid="people-list"
        data-order={people.map((p) => p.id).join(',')}
        hidden={pane !== 'people'}
      >
        {people.map((person) => (
          <PersonCard key={person.id} person={person} q={q} onIntro={() => setIntro({ kind: 'person', name: person.name })} />
        ))}
      </ul>
      <ul
        className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${pane === 'businesses' ? '' : 'hidden'}`}
        data-testid="business-grid"
        hidden={pane !== 'businesses'}
      >
        {tab === 'all'
          ? allBusinessCards.map(({ listing, hubs }) => (
              <BusinessCard
                key={listing.businessId}
                listing={listing}
                hubs={hubs}
                q={q}
                onIntro={() => setIntro({ kind: 'business', name: listing.companyName })}
              />
            ))
          : visibleListings.map((listing) => (
              <BusinessCard key={listing.id} listing={listing} q={q} onIntro={() => setIntro({ kind: 'business', name: listing.companyName })} />
            ))}
      </ul>

      {intro ? <IntroSheet kind={intro.kind} name={intro.name} onClose={() => setIntro(null)} /> : null}
    </section>
  );
}

function BusinessChip({ business }: { business: MockBusiness }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/70"
      data-testid={business.listingIds.length ? 'business-chip' : 'business-chip-static'}
    >
      <span className="h-4 w-4 shrink-0 overflow-hidden rounded">
        <MockPhoto src={business.logoUrl} label={business.name} className="rounded" width={16} height={16} eager />
      </span>
      <span className="truncate">{business.name}</span>
    </span>
  );
}

function PersonCard({ person, q, onIntro }: { person: MockPerson; q: string; onIntro: () => void }) {
  const businesses = businessesForPerson(person);
  const isSelf = person.id === MOCK_VIEWER_PERSON_ID;
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#222]" data-testid="person-card" data-person={person.id}>
      <Link href={`/mockup/network/people/${person.id}?${q}`} className="relative block aspect-square w-full overflow-hidden bg-white/5">
        <MockPhoto src={person.headshotUrl} label={person.name} className="" width={320} height={320} eager missing="headshot" />
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <Link href={`/mockup/network/people/${person.id}?${q}`} className="font-semibold text-white">
          {person.name}
        </Link>
        <p className="mt-1 text-sm text-white/60">{person.title.slice(0, 40)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {businesses.map((b) => (
            <BusinessChip key={b.id} business={b} />
          ))}
        </div>
        <p className="mt-2 text-sm text-white/70">{person.askMeAbout}</p>
        {person.foundingMember ? (
          <span className="mt-3 w-fit rounded-full bg-[#C6A664]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#C6A664]">
            Founding Member
          </span>
        ) : null}
        <div className="mt-auto pt-3" data-testid="person-card-action">
          <div className="flex min-h-7 items-center">
            {isSelf ? (
              <span className="text-xs text-white/45" data-testid="this-is-you">
                This is you
              </span>
            ) : (
              <button
                type="button"
                onClick={onIntro}
                className="w-fit rounded-full bg-[#C6A664] px-3 py-1.5 text-xs font-semibold text-black"
                data-testid="btn-intro-person"
              >
                Request intro
              </button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function BusinessCard({
  listing,
  hubs,
  q,
  onIntro,
}: {
  listing: MockListing;
  hubs?: HubSlug[];
  q: string;
  onIntro: () => void;
}) {
  const accent = HUB_ACCENTS[listing.hub];
  return (
    <li
      className="flex flex-col rounded-xl border border-white/[0.08] bg-[#222] p-4"
      data-testid="business-card"
      data-listing={listing.id}
      data-business={listing.businessId}
      style={{ borderTop: `3px solid ${accent.accent}` }}
    >
      {hubs && hubs.length > 0 ? (
        <div className="flex flex-wrap gap-1" data-testid="business-hub-tags">
          {hubs.map((hub) => (
            <span
              key={hub}
              className="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]"
              style={{ borderColor: `${HUB_ACCENTS[hub].soft}66`, color: HUB_ACCENTS[hub].soft }}
            >
              {hubLabel(hub)}
            </span>
          ))}
        </div>
      ) : (
        <span className="text-[11px] text-white/45">{HUB_COPY[listing.hub].name}</span>
      )}
      <Link href={`/mockup/network/business/${listing.hub}/${listing.slug}?${q}`} className="mt-3 flex items-center gap-3">
        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white/5">
          <MockPhoto
            src={listing.logoUrl ?? listing.photoUrl}
            label={listing.companyName}
            className="rounded-lg"
            width={40}
            height={40}
            eager
          />
        </span>
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-white">{listing.companyName}</h3>
          <p className="truncate text-xs text-white/50">{listing.category}</p>
        </div>
      </Link>
      <p className="mt-3 text-sm text-white/70">{listing.hook}</p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <Link href={`/mockup/network/business/${listing.hub}/${listing.slug}?${q}`} className="text-xs text-white/60 hover:text-white">
          View profile
        </Link>
        <button type="button" onClick={onIntro} className="rounded-full px-3 py-1.5 text-xs font-semibold text-black" style={{ backgroundColor: accent.soft }} data-testid="btn-intro-business">
          Request intro
        </button>
      </div>
    </li>
  );
}
