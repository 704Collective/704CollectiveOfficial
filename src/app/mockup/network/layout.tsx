import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { MockupShell } from '@/components/mockup/network-v2/MockupShell';
import { PreloadMockImages } from '@/components/mockup/network-v2/PreloadMockImages';
import { networkV2MockupLive } from '@/lib/network/mockupFlag';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: 'The Network mockup',
};

export default function NetworkV2MockupLayout({ children }: { children: ReactNode }) {
  if (!networkV2MockupLive()) notFound();
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#1A1A1A]" />}>
      <MockupShell>
        <PreloadMockImages />
        {children}
      </MockupShell>
    </Suspense>
  );
}
