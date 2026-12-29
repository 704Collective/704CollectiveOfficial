'use client';

import { useEffect, useState } from 'react';
import { cachedImageSrc, ensureCachedImage } from '@/lib/mockup/networkV2/imageCache';
import { NeutralTile } from './MockupShell';

const HUB_TILE = 'linear-gradient(135deg, #C6A664, #E8D5A3)';

export function MockPhoto({
  src,
  label,
  className,
  width,
  height,
  eager = false,
}: {
  src: string | null | undefined;
  label: string;
  className: string;
  width: number;
  height: number;
  eager?: boolean;
}) {
  const cached = src ? cachedImageSrc(src) : null;
  const [display, setDisplay] = useState<string | null>(cached);
  const [ready, setReady] = useState(Boolean(cached));

  useEffect(() => {
    if (!src) {
      setDisplay(null);
      setReady(false);
      return;
    }
    const hit = cachedImageSrc(src);
    if (hit) {
      setDisplay(hit);
      setReady(true);
      return;
    }
    let cancelled = false;
    setReady(false);
    void ensureCachedImage(src).then((url) => {
      if (cancelled) return;
      setDisplay(url);
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <span className={`relative block h-full w-full overflow-hidden ${className}`}>
      <span className="absolute inset-0" style={{ background: HUB_TILE }} aria-hidden="true" />
      {!src ? (
        <span className="absolute inset-0">
          <NeutralTile label={label} />
        </span>
      ) : null}
      {display ? (
        <img
          src={display}
          alt=""
          width={width}
          height={height}
          loading={eager ? 'eager' : 'lazy'}
          decoding={ready ? 'sync' : 'async'}
          className="absolute inset-0 h-full w-full object-cover"
          style={{ opacity: ready ? 1 : 0 }}
          onLoad={() => setReady(true)}
        />
      ) : null}
    </span>
  );
}
