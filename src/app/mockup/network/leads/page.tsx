'use client';

import { useMemo, useState } from 'react';
import { SampleTag, useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { canSeeMyLeads, ROLE_PERSONA } from '@/lib/mockup/networkV2/access';
import { MOCK_BUSINESSES, MOCK_LEADS } from '@/lib/mockup/networkV2/fixtures';
import type { MockLead } from '@/lib/mockup/networkV2/types';

export default function MockLeadsPage() {
  const role = useMockRole();
  const persona = ROLE_PERSONA[role];
  const ownedBusinessIds = MOCK_BUSINESSES.filter((b) => b.ownerId === persona).map((b) => b.id);
  const [leads, setLeads] = useState<MockLead[]>(MOCK_LEADS);

  const visible = useMemo(() => {
    if (role === 'admin') return leads;
    if (role === 'business' || role === 'partner') {
      return leads.filter((l) => l.ownerPersonId === persona || (l.businessId && ownedBusinessIds.includes(l.businessId)));
    }
    return [];
  }, [leads, ownedBusinessIds, persona, role]);

  if (!canSeeMyLeads(role)) {
    return <p className="text-white/60">My Leads is not part of this membership view.</p>;
  }

  const setStatus = (id: string, status: MockLead['status']) => {
    setLeads((rows) => rows.map((row) => (row.id === id ? { ...row, status } : row)));
  };

  return (
    <section className="space-y-4" data-testid="my-leads">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold">My Leads</h1>
        <SampleTag />
      </div>
      <p className="text-sm text-white/55">
        {role === 'admin'
          ? 'Super admin sees every routed intro.'
          : ownedBusinessIds.length
            ? 'A business owner sees the whole team. A person otherwise sees their own.'
            : 'A person sees their own routed intros.'}
      </p>
      <ul className="space-y-3">
        {visible.map((lead) => (
          <li key={lead.id} className="rounded-xl border border-white/[0.08] bg-[#222] p-4" data-testid="lead-row" data-status={lead.status}>
            <p className="font-semibold">{lead.targetName}</p>
            <p className="mt-1 text-sm text-white/60">
              {lead.fromName} ({lead.fromEmail})
            </p>
            <p className="mt-2 text-sm text-white/75">{lead.need}</p>
            <p className="mt-2 text-xs uppercase tracking-[0.12em] text-white/40">{lead.status.replace('_', ' ')}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" data-testid="lead-won" onClick={() => setStatus(lead.id, 'won')} className="rounded-full bg-emerald-500/20 px-3 py-1 text-xs text-emerald-300">
                Won
              </button>
              <button type="button" data-testid="lead-lost" onClick={() => setStatus(lead.id, 'lost')} className="rounded-full bg-red-500/20 px-3 py-1 text-xs text-red-300">
                Lost
              </button>
              <button type="button" data-testid="lead-noreply" onClick={() => setStatus(lead.id, 'no_reply')} className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/70">
                No reply
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
