'use client';

import { useMemo, useState } from 'react';
import { SampleTag, useMockRole } from '@/components/mockup/network-v2/MockupShell';
import { canSeeAdmin } from '@/lib/mockup/networkV2/access';
import { hubsCoveredByBusinesses, MOCK_ATTACH_REQUESTS, MOCK_PEOPLE } from '@/lib/mockup/networkV2/fixtures';
import type { AttachRequest } from '@/lib/mockup/networkV2/types';
import { HUB_COPY, type HubSlug } from '@/lib/network/hubs';

const MOCK_HUBS: HubSlug[] = ['nest', 'foundry', 'experience', 'reset'];

export default function MockAdminPage() {
  const role = useMockRole();
  const [personId, setPersonId] = useState('gabbi');
  const person = MOCK_PEOPLE.find((p) => p.id === personId) ?? MOCK_PEOPLE[0];
  const covered = useMemo(() => hubsCoveredByBusinesses(person), [person]);
  const [extra, setExtra] = useState<Record<string, { on: boolean; reason: string }>>(() => {
    const init: Record<string, { on: boolean; reason: string }> = {};
    for (const p of MOCK_PEOPLE) {
      for (const hub of MOCK_HUBS) {
        const found = p.extraHubs.find((e) => e.hub === hub);
        init[`${p.id}:${hub}`] = { on: Boolean(found), reason: found?.reason ?? '' };
      }
    }
    return init;
  });
  const [queue, setQueue] = useState<AttachRequest[]>(MOCK_ATTACH_REQUESTS);

  if (!canSeeAdmin(role)) {
    return <p className="text-white/60">Admin screens are for super admin only.</p>;
  }

  return (
    <section className="space-y-6" data-testid="admin-screen">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold">Member record</h1>
        <SampleTag />
      </div>
      <label className="block text-sm text-white/60">
        Person
        <select
          value={person.id}
          onChange={(e) => setPersonId(e.target.value)}
          className="mt-1 w-full rounded-lg border border-white/15 bg-[#222] px-3 py-2 text-white"
          data-testid="admin-person"
        >
          {MOCK_PEOPLE.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <div className="rounded-xl border border-white/[0.08] bg-[#222] p-4" data-testid="hub-switch">
        <h2 className="font-semibold">Hubs</h2>
        <p className="mt-1 text-sm text-white/55">Hubs covered by this person&apos;s businesses are ticked and greyed. Extra hubs can be ticked by hand.</p>
        <ul className="mt-3 space-y-3">
          {MOCK_HUBS.map((hub) => {
            const locked = covered.includes(hub);
            const key = `${person.id}:${hub}`;
            const state = extra[key] ?? { on: false, reason: '' };
            return (
              <li key={hub} className="rounded-lg border border-white/10 p-3">
                <label className={`flex items-center gap-2 text-sm ${locked ? 'text-white/40' : 'text-white'}`}>
                  <input
                    type="checkbox"
                    checked={locked || state.on}
                    disabled={locked}
                    data-testid={`hub-tick-${hub}`}
                    onChange={(e) => setExtra((prev) => ({ ...prev, [key]: { ...state, on: e.target.checked } }))}
                  />
                  {HUB_COPY[hub].name.replace('The ', '')}
                  {locked ? <span className="text-xs">covered by a business</span> : null}
                </label>
                {!locked ? (
                  <input
                    value={state.reason}
                    onChange={(e) => setExtra((prev) => ({ ...prev, [key]: { ...state, reason: e.target.value } }))}
                    placeholder="One-line reason"
                    className="mt-2 w-full rounded-lg border border-white/15 bg-[#1A1A1A] px-3 py-2 text-sm text-white"
                    data-testid={`hub-reason-${hub}`}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="rounded-xl border border-white/[0.08] bg-[#222] p-4" data-testid="attach-queue">
        <h2 className="font-semibold">Attach a person to a business</h2>
        <ul className="mt-3 space-y-3">
          {queue.map((req) => (
            <li key={req.id} className="rounded-lg border border-white/10 p-3" data-testid="attach-row" data-status={req.status}>
              <p className="font-semibold">
                {req.personName} to {req.businessName}
              </p>
              <p className="mt-1 text-sm text-white/55">{req.note}</p>
              <p className="mt-1 text-xs uppercase tracking-[0.12em] text-white/40">{req.status}</p>
              {req.status === 'pending' ? (
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    data-testid="attach-approve"
                    onClick={() => setQueue((rows) => rows.map((r) => (r.id === req.id ? { ...r, status: 'approved' } : r)))}
                    className="rounded-full bg-[#C6A664] px-3 py-1 text-xs font-semibold text-black"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    data-testid="attach-decline"
                    onClick={() => setQueue((rows) => rows.map((r) => (r.id === req.id ? { ...r, status: 'declined' } : r)))}
                    className="rounded-full border border-white/15 px-3 py-1 text-xs"
                  >
                    Decline
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
