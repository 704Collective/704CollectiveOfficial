'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { IntroSheet } from '@/components/mockup/network-v2/IntroSheet';
import { MockPhoto } from '@/components/mockup/network-v2/MockPhoto';
import { useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { canSeeDirectEmail, MOCK_VIEWER_PERSON_ID } from '@/lib/mockup/networkV2/access';
import { businessesForPerson, listingsForBusiness, personById } from '@/lib/mockup/networkV2/fixtures';

const SAMPLE_NOTE = 'Titles, ask-me-about lines and bios are sample text for this mockup.';

export default function MockPersonPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const role = useMockRole();
  const person = personById(id);
  const [intro, setIntro] = useState(false);
  const q = `as=${params.get('as') ?? role}`;

  if (!person) {
    return <p className="text-white/60">Person not found.</p>;
  }

  const businesses = businessesForPerson(person);
  const isSelf = person.id === MOCK_VIEWER_PERSON_ID;

  return (
    <section className="space-y-5" data-testid="person-page">
      <Link href={`/mockup/network?${q}`} className="text-sm text-white/55">
        Back to The Network
      </Link>
      <p className="text-xs text-white/40" data-testid="people-sample-note">
        {SAMPLE_NOTE}
      </p>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="h-28 w-28 overflow-hidden rounded-2xl bg-white/5">
          <MockPhoto src={person.headshotUrl} label={person.name} className="rounded-2xl" width={112} height={112} eager missing="headshot" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{person.name}</h1>
            {person.foundingMember ? (
              <span className="rounded-full bg-[#C6A664]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#C6A664]">
                Founding Member
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-white/65">{person.title.slice(0, 40)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {businesses.map((b) => (
              <span
                key={b.id}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/70"
                data-testid={b.listingIds.length ? 'business-chip' : 'business-chip-static'}
              >
                <span className="h-4 w-4 shrink-0 overflow-hidden rounded">
                  <MockPhoto src={b.logoUrl} label={b.name} className="rounded" width={16} height={16} eager />
                </span>
                <span className="truncate">{b.name}</span>
              </span>
            ))}
          </div>
          {canSeeDirectEmail(role) ? <p className="mt-2 text-sm text-[#C6A664]">{person.email}</p> : null}
          {isSelf ? (
            <p className="mt-3 text-xs text-white/45" data-testid="this-is-you">
              This is you
            </p>
          ) : (
            <button
              type="button"
              onClick={() => setIntro(true)}
              className="mt-3 rounded-full bg-[#C6A664] px-4 py-2 text-sm font-semibold text-black"
              data-testid="btn-intro-person"
            >
              Request intro
            </button>
          )}
        </div>
      </div>
      <p className="max-w-2xl text-sm leading-6 text-white/75">{person.bio.slice(0, 1000)}</p>
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-white/45">Businesses</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {businesses.map((b) => {
            const listing = listingsForBusiness(b.id)[0];
            if (!listing) return null;
            return (
              <li key={b.id}>
                <Link
                  href={`/mockup/network/business/${listing.hub}/${listing.slug}?${q}`}
                  className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#222] p-4"
                >
                  <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-white/5">
                    <MockPhoto src={b.logoUrl} label={b.name} className="rounded-lg" width={40} height={40} eager />
                  </span>
                  <span>
                    <p className="font-semibold">{b.name}</p>
                    <p className="mt-1 text-sm text-white/55">{listing.hook}</p>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-[0.12em] text-white/45">Social links</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {person.socials.map((s) => (
            <li key={s.label}>
              <a href={s.href} className="rounded-full border border-white/15 px-3 py-1 text-sm text-white/75">
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
      {intro ? <IntroSheet kind="person" name={person.name} onClose={() => setIntro(false)} /> : null}
    </section>
  );
}
