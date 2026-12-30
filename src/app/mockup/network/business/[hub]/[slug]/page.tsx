'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { IntroSheet } from '@/components/mockup/network-v2/IntroSheet';
import { MockPhoto } from '@/components/mockup/network-v2/MockPhoto';
import { SampleTag, useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { HUB_COPY, isVisibleHub } from '@/lib/network/hubs';
import { businessById, listingBySlug, personById } from '@/lib/mockup/networkV2/fixtures';

export default function MockBusinessPage() {
  const { hub, slug } = useParams<{ hub: string; slug: string }>();
  const params = useSearchParams();
  const role = useMockRole();
  const listing = listingBySlug(hub, slug);
  const [intro, setIntro] = useState(false);
  const q = `as=${params.get('as') ?? role}`;

  if (!listing || !isVisibleHub(hub)) {
    return <p className="text-white/60">Listing not found.</p>;
  }

  const business = businessById(listing.businessId);
  const team = (business?.teamIds ?? []).map((id) => personById(id)).filter(Boolean);

  return (
    <section className="space-y-5" data-testid="business-page">
      <Link href={`/mockup/network?${q}`} className="text-sm text-white/55">
        Back to The Network
      </Link>
      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#222]">
        <div className="relative h-44 bg-white/5">
          <MockPhoto src={listing.photoUrl} label={listing.companyName} className="" width={1200} height={176} eager />
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-[0.12em] text-white/45">{HUB_COPY[listing.hub].name}</p>
          <h1 className="mt-1 text-2xl font-bold">{listing.companyName}</h1>
          <p className="mt-1 text-sm text-[#C6A664]">{listing.category}</p>
          <p className="mt-3 text-white/80">{listing.hook}</p>
          <p className="mt-3 text-sm leading-6 text-white/70">{listing.description}</p>
          <dl className="mt-4 grid gap-2 text-sm text-white/65">
            <div>
              <dt className="text-white/40">Neighborhood</dt>
              <dd>{listing.neighborhood}</dd>
            </div>
            {listing.hasWebsite ? (
              <div>
                <dt className="text-white/40">Website</dt>
                <dd>Listed on the public hub page</dd>
              </div>
            ) : null}
            {listing.hasInstagram ? (
              <div>
                <dt className="text-white/40">Instagram</dt>
                <dd>Listed on the public hub page</dd>
              </div>
            ) : null}
          </dl>
          <button
            type="button"
            onClick={() => setIntro(true)}
            className="mt-4 rounded-full bg-[#C6A664] px-4 py-2 text-sm font-semibold text-black"
            data-testid="btn-intro-business"
          >
            Request intro
          </button>
        </div>
      </div>
      <div data-testid="team-row">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-white/45">Team</h2>
          {business?.sampleTeamOrder ? <SampleTag /> : null}
        </div>
        <ul className="mt-3 flex flex-wrap gap-3">
          {team.map((person) =>
            person ? (
              <li key={person.id}>
                <Link href={`/mockup/network/people/${person.id}?${q}`} className="flex w-28 flex-col items-center gap-2 text-center">
                  <span className="h-16 w-16 overflow-hidden rounded-full bg-white/5">
                    <MockPhoto src={person.headshotUrl} label={person.name} className="rounded-full" width={64} height={64} eager missing="headshot" />
                  </span>
                  <span className="text-sm font-semibold">{person.name}</span>
                  <span className="text-xs text-white/50">{person.title.slice(0, 40)}</span>
                </Link>
              </li>
            ) : null,
          )}
        </ul>
      </div>
      {intro ? <IntroSheet kind="business" name={listing.companyName} onClose={() => setIntro(false)} /> : null}
    </section>
  );
}
