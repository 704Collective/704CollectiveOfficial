'use client';

import { MOCK_BUSINESSES, MOCK_LISTINGS, MOCK_PEOPLE } from './fixtures';

const dataUrls = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const keepAlive: HTMLImageElement[] = [];

function mimeFor(src: string): string {
  return src.toLowerCase().includes('.png') ? 'image/png' : 'image/jpeg';
}

function toDataUrl(img: HTMLImageElement, src: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(img, 0, 0);
  try {
    return canvas.toDataURL(mimeFor(src));
  } catch {
    return src;
  }
}

export function cachedImageSrc(src: string): string | null {
  return dataUrls.get(src) ?? null;
}

export function ensureCachedImage(src: string): Promise<string> {
  const hit = dataUrls.get(src);
  if (hit) return Promise.resolve(hit);
  const existing = pending.get(src);
  if (existing) return existing;

  const job = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      const cached = toDataUrl(img, src);
      dataUrls.set(src, cached);
      keepAlive.push(img);
      pending.delete(src);
      resolve(cached);
    };
    img.onerror = () => {
      pending.delete(src);
      resolve(src);
    };
    img.src = src;
  });
  pending.set(src, job);
  return job;
}

export function mockImageUrls(): string[] {
  const urls = new Set<string>();
  for (const person of MOCK_PEOPLE) {
    if (person.headshotUrl) urls.add(person.headshotUrl);
  }
  for (const listing of MOCK_LISTINGS) {
    if (listing.logoUrl) urls.add(listing.logoUrl);
    if (listing.photoUrl) urls.add(listing.photoUrl);
  }
  for (const business of MOCK_BUSINESSES) {
    if (business.logoUrl) urls.add(business.logoUrl);
  }
  return [...urls];
}

export function preloadMockImages(): void {
  for (const src of mockImageUrls()) {
    void ensureCachedImage(src);
  }
}
