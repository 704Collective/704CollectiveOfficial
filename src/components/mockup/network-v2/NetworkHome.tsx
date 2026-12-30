'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { HUB_ACCENTS, HUB_COPY, type HubSlug } from '@/lib/network/hubs';
import { businessesForPerson, MOCK_LISTINGS, MOCK_PEOPLE } from '@/lib/mockup/networkV2/fixtures';
import type { MockListing, MockPerson } from '@/lib/mockup/networkV2/types';
import { preloadMockImages } from '@/lib/mockup/networkV2/imageCache';
import { IntroSheet } from './IntroSheet';
import { MockPhoto } from './MockPhoto';
import { SampleTag, useMockRole } from './MockupShell';

type Tab = 'all' | HubSlug;
type Pane = 'people' | 'businesses';

const MOCK_HUB_TABS: HubSlug[] = ['nest', 'foundry', 'experience', 'reset'];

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
        {([['all', 'All'] as const, ...MOCK_HUB_TABS.map((h) => [h, HUB_COPY[h].name.replace('The ', '')] as const)]).map(([key, label]) => {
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

      <ul
        className={`space-y-3 ${pane === 'people' ? '' : 'hidden'}`}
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
        {visibleListings.map((listing) => (
          <BusinessCard key={listing.id} listing={listing} q={q} onIntro={() => setIntro({ kind: 'business', name: listing.companyName })} />
        ))}
      </ul>

      {intro ? <IntroSheet kind={intro.kind} name={intro.name} onClose={() => setIntro(null)} /> : null}
    </section>
  );
}

function PersonCard({ person, q, onIntro }: { person: MockPerson; q: string; onIntro: () => void }) {
  const businesses = businessesForPerson(person);
  const sample = person.sample.title || person.sample.askMeAbout;
  return (
    <li className="rounded-xl border border-white/[0.08] bg-[#222] p-4" data-testid="person-card" data-person={person.id}>
      <div className="flex gap-3">
        <Link href={`/mockup/network/people/${person.id}?${q}`} className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-white/5">
          <MockPhoto src={person.headshotUrl} label={person.name} className="rounded-xl" width={64} height={64} eager missing="headshot" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/mockup/network/people/${person.id}?${q}`} className="font-semibold text-white">
              {person.name}
            </Link>
            {person.foundingMember ? (
              <span className="rounded-full bg-[#C6A664]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#C6A664]">
                Founding Member
              </span>
            ) : null}
            {sample ? <SampleTag /> : null}
          </div>
          <p className="mt-1 text-sm text-white/60">{person.title.slice(0, 40)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {businesses.map((b) => (
              <span key={b.id} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/70">
                <span className="h-4 w-4 overflow-hidden rounded">
                  <MockPhoto src={b.logoUrl} label={b.name} className="rounded" width={16} height={16} eager />
                </span>
                {b.name}
              </span>
            ))}
          </div>
          <p className="mt-2 text-sm text-white/70">{person.askMeAbout}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onIntro}
        className="mt-3 rounded-full bg-[#C6A664] px-3 py-1.5 text-xs font-semibold text-black"
        data-testid="btn-intro-person"
      >
        Request intro
      </button>
    </li>
  );
}

function BusinessCard({ listing, q, onIntro }: { listing: MockListing; q: string; onIntro: () => void }) {
  const accent = HUB_ACCENTS[listing.hub];
  return (
    <li
      className="flex flex-col rounded-xl border border-white/[0.08] bg-[#222] p-4"
      data-testid="business-card"
      data-listing={listing.id}
      style={{ borderTop: `3px solid ${accent.accent}` }}
    >
      <span className="text-[11px] text-white/45">{HUB_COPY[listing.hub].name}</span>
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
