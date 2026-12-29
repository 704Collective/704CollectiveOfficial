'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ROLE_LABEL, canSeeAdmin, canSeeMyLeads, canSeeMyListing } from '@/lib/mockup/networkV2/access';
import type { MockRole } from '@/lib/mockup/networkV2/types';
import { DASHBOARD_MAIN_WIDE } from '@/lib/dashboard-layout';

const RoleContext = createContext<MockRole>('social');

export function useMockRole(): MockRole {
  return useContext(RoleContext);
}

function parseRole(value: string | null): MockRole {
  if (value === 'business' || value === 'partner' || value === 'admin' || value === 'social') return value;
  return 'social';
}

export function MockupShell({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const role = parseRole(params.get('as'));

  const hrefWithRole = (path: string) => `${path}?as=${role}`;

  const setRole = (next: MockRole) => {
    const nextParams = new URLSearchParams(params.toString());
    nextParams.set('as', next);
    router.replace(`${pathname}?${nextParams.toString()}`);
  };

  const nav = useMemo(() => {
    const items = [{ href: '/mockup/network', label: 'The Network' }];
    if (canSeeMyLeads(role)) items.push({ href: '/mockup/network/leads', label: 'My Leads' });
    if (canSeeMyListing(role)) items.push({ href: '/mockup/network/listing', label: 'My Listing' });
    if (canSeeAdmin(role)) items.push({ href: '/mockup/network/admin', label: 'Admin' });
    return items;
  }, [role]);

  return (
    <RoleContext.Provider value={role}>
      <div className="min-h-screen bg-[#1A1A1A] text-white" data-testid="network-v2-mockup">
        <header className="border-b border-white/10 bg-[#141414]">
          <div className={`${DASHBOARD_MAIN_WIDE} flex flex-wrap items-center justify-between gap-3 py-3`}>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#C6A664]">Member portal mockup</p>
              <p className="text-lg font-semibold">The Network</p>
            </div>
            <nav className="flex flex-wrap gap-2" aria-label="Mockup">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={hrefWithRole(item.href)}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-sm text-white/80 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main id="main-content" className={`${DASHBOARD_MAIN_WIDE} pb-64`}>
          {children}
        </main>
        <div
          className="fixed bottom-3 left-3 right-3 z-50 mx-auto max-w-3xl rounded-2xl border border-white/15 bg-[#111]/95 p-2 shadow-2xl sm:p-3"
          data-testid="viewing-as"
        >
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/50">Viewing as</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(ROLE_LABEL) as MockRole[]).map((key) => (
              <button
                key={key}
                type="button"
                data-testid={`role-${key}`}
                onClick={() => setRole(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${role === key ? 'bg-[#C6A664] text-black' : 'border border-white/15 text-white/75'}`}
              >
                {ROLE_LABEL[key]}
              </button>
            ))}
          </div>
        </div>
      </div>
    </RoleContext.Provider>
  );
}

export function SampleTag() {
  return (
    <span className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-white/45" data-testid="sample-text">
      sample text
    </span>
  );
}

export function NeutralTile({ label }: { label: string }) {
  return (
    <div
      className="flex h-full w-full items-center justify-center bg-white/10 text-sm font-semibold text-white/70"
      aria-hidden="true"
    >
      {label.slice(0, 1)}
    </div>
  );
}
