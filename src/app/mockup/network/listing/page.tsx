'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SampleTag, useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { canSeeMyListing, ROLE_PERSONA } from '@/lib/mockup/networkV2/access';
import { listingsForBusiness, MOCK_BUSINESSES } from '@/lib/mockup/networkV2/fixtures';

export default function MockListingPage() {
  const role = useMockRole();
  const params = useSearchParams();
  const persona = ROLE_PERSONA[role];
  const q = `as=${params.get('as') ?? role}`;
  const owned = MOCK_BUSINESSES.filter((b) => b.ownerId === persona);

  if (!canSeeMyListing(role)) {
    return <p className="text-white/60">My Listing is not part of this membership view.</p>;
  }

  return (
    <section className="space-y-4" data-testid="my-listing">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold">My Listing</h1>
        <SampleTag />
      </div>
      <p className="text-sm text-white/55">Read-only mock of the listings this role owns. Nothing is saved.</p>
      <ul className="space-y-3">
        {owned.flatMap((b) =>
          listingsForBusiness(b.id).map((listing) => (
            <li key={listing.id} className="rounded-xl border border-white/[0.08] bg-[#222] p-4">
              <p className="font-semibold">{listing.companyName}</p>
              <p className="mt-1 text-sm text-white/55">{listing.category}</p>
              <Link href={`/mockup/network/business/${listing.hub}/${listing.slug}?${q}`} className="mt-2 inline-block text-sm text-[#C6A664]">
                Open listing
              </Link>
            </li>
          )),
        )}
      </ul>
    </section>
  );
}
