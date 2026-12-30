'use client';

import { useEffect, useRef, useState } from 'react';
import { cachedImageSrc, ensureCachedImage } from '@/lib/mockup/networkV2/imageCache';

const HUB_TILE = 'linear-gradient(135deg, #C6A664, #E8D5A3)';

export function initialsFor(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function MissingHeadshotTile({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <span
      className="absolute inset-0 flex flex-col items-center justify-center bg-[#2A2A2A] text-[#C6A664]"
      data-testid="missing-headshot"
    >
      <span className={`font-semibold tracking-[0.08em] ${compact ? 'text-sm' : 'text-lg'}`}>{initialsFor(label)}</span>
      <span className={`mt-0.5 px-1 text-center uppercase tracking-[0.08em] text-white/45 ${compact ? 'text-[7px] leading-tight' : 'text-[9px]'}`}>
        headshot needed
      </span>
    </span>
  );
}

export function MockPhoto({
  src,
  label,
  className,
  width,
  height,
  eager = false,
  missing = 'logo',
  position,
  fit,
  background,
}: {
  src: string | null | undefined;
  label: string;
  className: string;
  width: number;
  height: number;
  eager?: boolean;
  missing?: 'logo' | 'headshot';
  position?: string;
  fit?: 'cover' | 'contain';
  background?: string;
}) {
  const cached = src ? cachedImageSrc(src) : null;
  const [display, setDisplay] = useState<string | null>(cached ?? src ?? null);
  const [ready, setReady] = useState(Boolean(cached));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!src) {
      setDisplay(null);
      setReady(false);
      setFailed(false);
      setAttempt(0);
      return;
    }
    const hit = cachedImageSrc(src);
    setDisplay(hit ?? src);
    setReady(Boolean(hit));
    setFailed(false);
    setAttempt(0);
    let cancelled = false;
    void ensureCachedImage(src).then((url) => {
      if (cancelled) return;
      setDisplay(url);
      setFailed(false);
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !display) return;
    if (img.complete && img.naturalWidth > 0) setReady(true);
  }, [display, attempt]);

  useEffect(() => {
    if (!src || ready || failed) return;
    const timer = window.setTimeout(() => {
      const img = imgRef.current;
      if (img?.complete && img.naturalWidth > 0) {
        setReady(true);
        return;
      }
      if (attempt === 0) {
        setAttempt(1);
        setDisplay(src);
        return;
      }
      setFailed(true);
    }, 20000);
    return () => window.clearTimeout(timer);
  }, [src, ready, failed, attempt, display]);

  const showMissing = !src || failed;

  return (
    <span className={`relative block h-full w-full overflow-hidden ${className}`}>
      {showMissing ? (
        missing === 'headshot' ? (
          <MissingHeadshotTile label={label} compact={width <= 64} />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-white/10 text-sm font-semibold text-white/70" aria-hidden="true">
            {initialsFor(label).slice(0, 1)}
          </span>
        )
      ) : (
        <>
          <span className="absolute inset-0" style={{ background: HUB_TILE }} aria-hidden="true" />
          {display ? (
            <img
              ref={imgRef}
              src={attempt > 0 && src ? src : display}
              alt=""
              width={width}
              height={height}
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
              style={{
                opacity: ready ? 1 : 0,
                objectPosition: position ?? (missing === 'headshot' ? '50% 15%' : undefined),
                objectFit: fit,
                backgroundColor: background,
              }}
              onLoad={() => setReady(true)}
              onError={() => {
                if (attempt === 0) {
                  setAttempt(1);
                  setReady(false);
                  if (src) setDisplay(src);
                  return;
                }
                setFailed(true);
                setReady(false);
              }}
            />
          ) : null}
        </>
      )}
    </span>
  );
}
