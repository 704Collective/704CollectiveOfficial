// Live membership purchase guard.
// An account with a live membership must not start a second membership checkout.
// Keep in lockstep with supabase/functions/_shared/liveMembershipPurchase.ts.

export type LiveMembershipProfile = {
  subscription_status?: string | null;
  subscription_ends_at?: string | null;
  membership_override?: boolean | null;
  cancel_at_period_end?: boolean | null;
  subscription_paused_until?: string | null;
  subscription_id?: string | null;
};

export type LiveMembershipBlock = {
  blocked: boolean;
  pastDue: boolean;
  endsAt: string | null;
  message: string | null;
};

const LIVE_STATUSES = new Set(['active', 'trialing', 'past_due', 'paused']);

export const ALREADY_MEMBER_MESSAGE = 'You already have an active membership.';

function paidWindowOpen(endsAt: string | null | undefined, nowMs: number): boolean {
  if (!endsAt) return false;
  const ends = Date.parse(endsAt);
  return !Number.isNaN(ends) && ends > nowMs;
}

export function formatAccessEndsLabel(endsAtIso: string): string {
  return new Date(endsAtIso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/New_York',
  });
}

export function liveMembershipPurchaseBlock(
  p: LiveMembershipProfile | null | undefined,
  nowMs = Date.now(),
): LiveMembershipBlock {
  if (!p) {
    return { blocked: false, pastDue: false, endsAt: null, message: null };
  }

  const status = (p.subscription_status ?? '').toLowerCase();
  const pastDue = status === 'past_due';
  const override = p.membership_override === true;
  const liveStatus = LIVE_STATUSES.has(status);
  const pausedByHand =
    Boolean(p.subscription_id) &&
    typeof p.subscription_paused_until === 'string' &&
    p.subscription_paused_until.trim() !== '';
  const cancelPending =
    p.cancel_at_period_end === true && paidWindowOpen(p.subscription_ends_at, nowMs);
  const canceledStillPaid =
    (status === 'canceled' || status === 'cancelled') &&
    paidWindowOpen(p.subscription_ends_at, nowMs);

  const blocked = override || liveStatus || pausedByHand || cancelPending || canceledStillPaid;
  if (!blocked) {
    return { blocked: false, pastDue: false, endsAt: null, message: null };
  }

  const endsAt =
    (cancelPending || canceledStillPaid) && p.subscription_ends_at
      ? p.subscription_ends_at
      : null;
  const message = endsAt
    ? `${ALREADY_MEMBER_MESSAGE} Your current access ends on ${formatAccessEndsLabel(endsAt)}.`
    : ALREADY_MEMBER_MESSAGE;

  return { blocked: true, pastDue, endsAt, message };
}

export function liveMembershipRedirectPath(block: LiveMembershipBlock): string {
  const params = new URLSearchParams();
  params.set('membership', 'already');
  if (block.endsAt) params.set('ends', block.endsAt);
  const base = block.pastDue ? '/dashboard/settings' : '/dashboard';
  return `${base}?${params.toString()}`;
}

export function alreadyMemberNoteFromSearch(
  membership: string | null,
  ends: string | null,
): string | null {
  if (membership !== 'already') return null;
  if (ends && paidWindowOpen(ends, Date.now())) {
    return `${ALREADY_MEMBER_MESSAGE} Your current access ends on ${formatAccessEndsLabel(ends)}.`;
  }
  return ALREADY_MEMBER_MESSAGE;
}
