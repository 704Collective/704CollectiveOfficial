'use client';

import { useState } from 'react';

export function IntroSheet({
  kind,
  name,
  onClose,
}: {
  kind: 'person' | 'business';
  name: string;
  onClose: () => void;
}) {
  const [need, setNeed] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-4 sm:items-center" role="dialog" aria-modal="true" data-testid="intro-dialog">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#1F1F1F] p-5">
        {sent ? (
          <div data-testid="intro-confirm">
            <h2 className="text-lg font-bold">This is a mockup. Nothing was sent.</h2>
            <p className="mt-2 text-sm text-white/70">
              {kind === 'person'
                ? `In the live Network, this intro would go to ${name}.`
                : `In the live Network, this intro would go to the business, ${name}.`}
            </p>
            <button type="button" onClick={onClose} className="mt-4 w-full rounded-full bg-[#C6A664] py-2.5 text-sm font-semibold text-black">
              Close
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold">Intro to {name}</h2>
              <button type="button" onClick={onClose} className="text-white/50" aria-label="Close">
                Close
              </button>
            </div>
            <p className="mt-2 text-sm text-white/60">
              {kind === 'person' ? `This intro goes to ${name}.` : `This intro goes to the business, ${name}.`}
            </p>
            <label className="mt-4 block text-xs text-white/60">
              What do you need?
              <input
                value={need}
                onChange={(e) => setNeed(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#222] px-3 py-2 text-sm text-white"
                data-testid="intro-need"
              />
            </label>
            <label className="mt-3 block text-xs text-white/60">
              Anything they should know
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#222] px-3 py-2 text-sm text-white"
                data-testid="intro-message"
              />
            </label>
            <button
              type="button"
              onClick={() => setSent(true)}
              className="mt-4 w-full rounded-full bg-[#C6A664] py-2.5 text-sm font-semibold text-black"
              data-testid="intro-submit"
            >
              Send intro request
            </button>
          </>
        )}
      </div>
    </div>
  );
}
