'use client';

import { MOCK_BUSINESSES, MOCK_LISTINGS, MOCK_PEOPLE } from './fixtures';

const dataUrls = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const failed = new Set<string>();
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

function loadImage(src: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (ok && img.naturalWidth > 0) resolve(img);
      else reject(new Error('image failed'));
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = src;
    if (img.complete) finish(img.naturalWidth > 0);
  });
}

async function loadWithRetry(src: string, cors: boolean): Promise<HTMLImageElement> {
  try {
    return await loadImage(src, cors);
  } catch {
    return await loadImage(src, cors);
  }
}

export function cachedImageSrc(src: string): string | null {
  return dataUrls.get(src) ?? null;
}

export function imageFailed(src: string): boolean {
  return failed.has(src);
}

export function ensureCachedImage(src: string): Promise<string> {
  const hit = dataUrls.get(src);
  if (hit) return Promise.resolve(hit);
  const existing = pending.get(src);
  if (existing) return existing;

  const job = (async () => {
    try {
      const img = await loadWithRetry(src, false);
      let cached = src;
      try {
        const corsImg = await loadImage(src, true);
        cached = toDataUrl(corsImg, src);
      } catch {
        cached = src;
      }
      dataUrls.set(src, cached);
      failed.delete(src);
      keepAlive.push(img);
      return cached;
    } catch {
      failed.add(src);
      return src;
    } finally {
      pending.delete(src);
    }
  })();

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
