import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SOCIAL_TIER } from '@/lib/pricing';
import { isBlindersLive } from '@/lib/promoPages/blinders';
import { SITE_URL } from '@/lib/siteMetadata';
import BlindersClient from './BlindersClient';

// The window is checked on every request, never frozen at build time.
export const dynamic = 'force-dynamic';

const TITLE = 'Your first month of Social for $35 | 704 Collective';
const DESCRIPTION = `Charlotte's members-only social club. One price, every event included. This weekend only, your first month is $35 instead of ${SOCIAL_TIER.monthlyPrice}.`;
const SHARE_IMAGE = '/promo/blinders/hero-desktop.jpg';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  alternates: { canonical: `${SITE_URL}/blinders` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/blinders`,
    siteName: '704 Collective',
    images: [{ url: SHARE_IMAGE, width: 1465, height: 916, alt: '704 Collective' }],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [SHARE_IMAGE],
  },
};

export default function BlindersPage() {
  // Temporary redirect: the offer is over, the page is not gone for good.
  if (!isBlindersLive()) redirect('/social');
  return <BlindersClient />;
}
