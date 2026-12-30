import type { HubSlug } from '@/lib/network/hubs';

export type MockRole = 'social' | 'business' | 'partner' | 'admin';

export type SampleFields = {
  title?: boolean;
  askMeAbout?: boolean;
  bio?: boolean;
  socials?: boolean;
  email?: boolean;
  teamOrder?: boolean;
};

export type MockPerson = {
  id: string;
  name: string;
  title: string;
  askMeAbout: string;
  bio: string;
  headshotUrl: string | null;
  foundingMember: boolean;
  founder: boolean;
  hubs: HubSlug[];
  extraHubs: { hub: HubSlug; reason: string }[];
  businessIds: string[];
  email: string;
  socials: { label: string; href: string }[];
  sample: SampleFields;
};

export type MockListing = {
  id: string;
  businessId: string;
  hub: HubSlug;
  slug: string;
  companyName: string;
  category: string;
  hook: string;
  description: string;
  neighborhood: string;
  logoUrl: string | null;
  photoUrl: string | null;
  /** Per-listing banner override. Omit to use the default upper-third focal point. */
  banner?: { position: string; fit?: 'cover' | 'contain'; background?: string };
  websiteUrl: string | null;
  instagramUrl: string | null;
};

export type MockBusiness = {
  id: string;
  name: string;
  logoUrl: string | null;
  listingIds: string[];
  teamIds: string[];
  ownerId: string;
  introEmail: string;
  sampleTeamOrder: boolean;
};

export type MockLead = {
  id: string;
  targetKind: 'person' | 'business';
  targetId: string;
  targetName: string;
  fromName: string;
  fromEmail: string;
  need: string;
  status: 'new' | 'won' | 'lost' | 'no_reply';
  ownerPersonId: string;
  businessId: string | null;
};

export type AttachRequest = {
  id: string;
  personName: string;
  businessName: string;
  note: string;
  status: 'pending' | 'approved' | 'declined';
};
