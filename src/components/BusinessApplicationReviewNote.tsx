'use client';

/** Small note for a live member whose business application is still pending. */
export function BusinessApplicationReviewNote({
  applicationStatus,
}: {
  applicationStatus?: string | null;
}) {
  if (applicationStatus !== 'pending') return null;
  return (
    <p
      data-testid="business-application-review-note"
      role="status"
      className="rounded-lg border border-[#C6A664]/30 bg-[#C6A664]/10 px-4 py-3 text-sm text-[#C6A664]"
    >
      Your business application is under review
    </p>
  );
}
