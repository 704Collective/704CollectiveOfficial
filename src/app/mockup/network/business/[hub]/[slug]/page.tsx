'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { IntroSheet } from '@/components/mockup/network-v2/IntroSheet';
import { MockPhoto } from '@/components/mockup/network-v2/MockPhoto';
import { useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { HUB_COPY, isVisibleHub } from '@/lib/network/hubs';
import { businessById, listingBySlug, personById } from '@/lib/mockup/networkV2/fixtures';

// Upper third by default, where faces usually sit in a banner photo.
const DEFAULT_BANNER_POSITION = '50% 25%';

function linkLabel(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}

function ExternalLinkRow({ label, url, testId }: { label: string; url: string; testId: string }) {
  return (
    <div>
      <dt className="text-white/40">{label}</dt>
      <dd>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block break-all py-0.5 text-[#C6A664] underline-offset-2 hover:underline"
          data-testid={testId}
        >
          {linkLabel(url)}
        </a>
      </dd>
    </div>
  );
}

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
        <div className="relative aspect-[16/10] bg-white/5 sm:aspect-[2/1] lg:aspect-[5/2]" data-testid="business-banner">
          <MockPhoto
            src={listing.photoUrl}
            label={listing.companyName}
            className=""
            width={1200}
            height={480}
            eager
            position={listing.banner?.position ?? DEFAULT_BANNER_POSITION}
            fit={listing.banner?.fit}
            background={listing.banner?.background}
          />
        </div>
        <div className="p-5">
          <p className="text-[11px] uppercase tracking-[0.12em] text-white/45">{HUB_COPY[listing.hub].name}</p>
          <div className="mt-2 flex items-center gap-3">
            <span className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-white/5" data-testid="business-logo">
              <MockPhoto
                src={listing.logoUrl ?? listing.photoUrl}
                label={listing.companyName}
                className="rounded-lg"
                width={56}
                height={56}
                eager
              />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold">{listing.companyName}</h1>
              <p className="mt-0.5 text-sm text-[#C6A664]">{listing.category}</p>
            </div>
          </div>
          <p className="mt-3 text-white/80">{listing.hook}</p>
          <p className="mt-3 text-sm leading-6 text-white/70">{listing.description}</p>
          <dl className="mt-4 grid gap-2 text-sm text-white/65">
            <div>
              <dt className="text-white/40">Areas served</dt>
              <dd>{listing.neighborhood}</dd>
            </div>
            {listing.websiteUrl ? <ExternalLinkRow label="Website" url={listing.websiteUrl} testId="business-website" /> : null}
            {listing.instagramUrl ? <ExternalLinkRow label="Instagram" url={listing.instagramUrl} testId="business-instagram" /> : null}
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
        <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-white/45">Team</h2>
        <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-5 sm:gap-6">
          {team.map((person) =>
            person ? (
              <li key={person.id}>
                <Link
                  href={`/mockup/network/people/${person.id}?${q}`}
                  className="group flex w-[6.75rem] flex-col items-center gap-2 text-center sm:w-40"
                >
                  <span className="h-24 w-24 overflow-hidden rounded-full bg-white/5 ring-[#C6A664] transition group-hover:ring-2 group-focus-visible:ring-2 sm:h-32 sm:w-32">
                    <MockPhoto src={person.headshotUrl} label={person.name} className="rounded-full" width={128} height={128} eager missing="headshot" />
                  </span>
                  <span className="text-sm font-semibold group-hover:text-[#C6A664] sm:text-base">{person.name}</span>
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
