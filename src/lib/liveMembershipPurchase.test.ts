import { describe, expect, it } from 'vitest';
import {
  ALREADY_MEMBER_MESSAGE,
  liveMembershipPurchaseBlock,
  liveMembershipRedirectPath,
} from './liveMembershipPurchase';

const NOW = Date.parse('2026-12-28T21:00:00.000Z');
const FUTURE = '2027-01-27T00:00:00.000Z';
const PAST = '2026-11-01T00:00:00.000Z';

describe('liveMembershipPurchaseBlock', () => {
  it('allows a never-member', () => {
    expect(liveMembershipPurchaseBlock({ subscription_status: 'inactive' }, NOW).blocked).toBe(false);
  });

  it('allows a former member whose paid window has ended', () => {
    expect(
      liveMembershipPurchaseBlock(
        { subscription_status: 'canceled', subscription_ends_at: PAST },
        NOW,
      ).blocked,
    ).toBe(false);
  });

  it('blocks active, past_due, override, paused, and cancel-pending', () => {
    expect(liveMembershipPurchaseBlock({ subscription_status: 'active' }, NOW).blocked).toBe(true);
    expect(liveMembershipPurchaseBlock({ subscription_status: 'past_due' }, NOW).pastDue).toBe(true);
    expect(liveMembershipPurchaseBlock({ membership_override: true }, NOW).blocked).toBe(true);
    expect(
      liveMembershipPurchaseBlock(
        {
          subscription_status: 'inactive',
          subscription_id: 'sub_123',
          subscription_paused_until: FUTURE,
        },
        NOW,
      ).blocked,
    ).toBe(true);
    const pending = liveMembershipPurchaseBlock(
      {
        subscription_status: 'active',
        cancel_at_period_end: true,
        subscription_ends_at: FUTURE,
      },
      NOW,
    );
    expect(pending.blocked).toBe(true);
    expect(pending.message).toContain('Your current access ends on');
  });

  it('sends past_due members to billing settings', () => {
    const block = liveMembershipPurchaseBlock({ subscription_status: 'past_due' }, NOW);
    expect(liveMembershipRedirectPath(block)).toContain('/dashboard/settings');
    expect(block.message).toBe(ALREADY_MEMBER_MESSAGE);
  });
});
