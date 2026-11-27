'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { BF_SALE, isBfSaleActive } from '@/lib/bfWindow';

const DISMISS_KEY = 'bf26_banner_dismissed';

function setBannerHeight(px: number) {
  document.documentElement.style.setProperty('--banner-height', `${px}px`);
}

function hiddenPath(pathname: string): boolean {
  return (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/partners/admin') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/auth')
  );
}

/**
 * Renders `whenOn` only while the Black Friday window is open.
 * First paint is `whenOff`, so a closed window stays on today's copy.
 */
export function BfSaleGate({
  whenOn,
  whenOff,
}: {
  whenOn: React.ReactNode;
  whenOff: React.ReactNode;
}) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(isBfSaleActive());
  }, []);
  return <>{on ? whenOn : whenOff}</>;
}

export function BfSaleBanner() {
  const pathname = usePathname() || '/';
  const { isActiveMember, loading } = useAuth();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [saleOn, setSaleOn] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setSaleOn(isBfSaleActive());
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);

  const visible = saleOn && !dismissed && !hiddenPath(pathname) && !loading && !isActiveMember;

  useEffect(() => {
    if (!visible) {
      setBannerHeight(0);
      return;
    }
    const link = linkRef.current;
    if (link) {
      link.style.fontSize = '13px';
      for (let i = 0; i < 4 && link.scrollWidth > link.clientWidth + 1; i++) {
        const current = parseFloat(link.style.fontSize) || 13;
        const fitted = (current * link.clientWidth) / link.scrollWidth;
        link.style.fontSize = `${Math.max(9, fitted)}px`;
      }
    }
    const bar = document.getElementById('bf-sale-banner');
    if (bar) setBannerHeight(bar.offsetHeight);
    return () => setBannerHeight(0);
  }, [visible, pathname]);

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  if (!visible) return null;

  return (
    <div
      id="bf-sale-banner"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 70,
        backgroundColor: '#000000',
        color: '#C6A664',
        display: 'flex',
        alignItems: 'center',
        minHeight: '32px',
      }}
    >
      <Link
        ref={linkRef}
        href="/join"
        style={{
          flex: 1,
          display: 'block',
          padding: '8px 36px 8px 12px',
          color: '#C6A664',
          fontSize: '13px',
          fontWeight: 600,
          lineHeight: 1.2,
          letterSpacing: '-0.02em',
          textAlign: 'center',
          textDecoration: 'none',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
        }}
      >
        Black Friday: ${BF_SALE.price}/mo for your first {BF_SALE.months} months. Ends Monday at midnight.
      </Link>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        style={{
          position: 'absolute',
          right: 4,
          top: 0,
          bottom: 0,
          width: 32,
          border: 'none',
          background: 'transparent',
          color: '#C6A664',
          fontSize: '16px',
          lineHeight: 1,
          cursor: 'pointer',
          padding: 0,
        }}
      >
        ×
      </button>
    </div>
  );
}
