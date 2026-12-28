'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { alreadyMemberNoteFromSearch } from '@/lib/liveMembershipPurchase';

function AlreadyMemberNoteInner() {
  const searchParams = useSearchParams();
  const note = alreadyMemberNoteFromSearch(
    searchParams.get('membership'),
    searchParams.get('ends'),
  );
  if (!note) return null;
  return (
    <p
      data-testid="already-member-note"
      role="status"
      className="rounded-lg border border-[#C6A664]/30 bg-[#C6A664]/10 px-4 py-3 text-sm text-[#C6A664]"
    >
      {note}
    </p>
  );
}

/** Shown only after a live member is sent off a join or checkout page. */
export function AlreadyMemberNote() {
  return (
    <Suspense fallback={null}>
      <AlreadyMemberNoteInner />
    </Suspense>
  );
}
