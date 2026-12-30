import type { MockRole } from './types';

export function canSeeDirectEmail(role: MockRole): boolean {
  return role === 'business' || role === 'admin';
}

export function canSeeMyLeads(role: MockRole): boolean {
  return role === 'business' || role === 'partner' || role === 'admin';
}

export function canSeeMyListing(role: MockRole): boolean {
  return role === 'business' || role === 'partner' || role === 'admin';
}

export function canSeeAdmin(role: MockRole): boolean {
  return role === 'admin';
}

export const ROLE_LABEL: Record<MockRole, string> = {
  social: 'Social member',
  business: 'Business member',
  partner: 'Partner or listing-only',
  admin: 'Super admin',
};

export const ROLE_PERSONA: Record<MockRole, string> = {
  social: 'social-viewer',
  business: 'adam',
  partner: 'karim',
  admin: 'adam',
};

export const MOCK_VIEWER_PERSON_ID = 'adam';
