import { describe, expect, it } from 'vitest';
import { DEFAULT_OG_IMAGE } from '../siteMetadata';
import { hubOgImage, listingShareImage } from './hubOgImage';

const HUB_FILES = 'https://example.supabase.co/storage/v1/object/public/hub-files/listings';
// Already in display order, the way getHubCategories returns them.
const cats = [{ id: 'cat-first' }, { id: 'cat-second' }, { id: 'cat-third' }];
const seat = (category_id: string, photo_urls: string[] | null) => ({ kind: 'seat' as const, category_id, photo_urls });
const spotlight = (category_id: string, photo_urls: string[] | null) => ({ kind: 'spotlight' as const, category_id, photo_urls });

describe('hubOgImage', () => {
  it('falls back to the site default when the hub has no live listings', () => {
    expect(hubOgImage(cats, [])).toBe(DEFAULT_OG_IMAGE);
    expect(hubOgImage([], [])).toBe(DEFAULT_OG_IMAGE);
    expect(DEFAULT_OG_IMAGE).toBe('https://704collective.com/og-image.png');
  });

  it('uses the first photo of the seat whose category sorts first, not the first row returned', () => {
    const listings = [
      seat('cat-third', [`${HUB_FILES}/c/hero.jpg`]),
      seat('cat-first', [`${HUB_FILES}/a/hero.jpg`, `${HUB_FILES}/a/second.jpg`]),
      seat('cat-second', [`${HUB_FILES}/b/hero.jpg`]),
    ];
    expect(hubOgImage(cats, listings)).toBe(`${HUB_FILES}/a/hero.jpg`);
  });

  it('ignores spotlight listings, even in an earlier category', () => {
    const listings = [spotlight('cat-first', [`${HUB_FILES}/spot/hero.jpg`]), seat('cat-second', [`${HUB_FILES}/b/hero.jpg`])];
    expect(hubOgImage(cats, listings)).toBe(`${HUB_FILES}/b/hero.jpg`);
    expect(hubOgImage(cats, [spotlight('cat-first', [`${HUB_FILES}/spot/hero.jpg`])])).toBe(DEFAULT_OG_IMAGE);
  });

  it('skips a seat with no photo and takes the next seat in category order', () => {
    const listings = [seat('cat-first', null), seat('cat-second', []), seat('cat-third', [`${HUB_FILES}/c/hero.jpg`])];
    expect(hubOgImage(cats, listings)).toBe(`${HUB_FILES}/c/hero.jpg`);
    expect(hubOgImage(cats, [seat('cat-first', null), seat('cat-second', ['  '])])).toBe(DEFAULT_OG_IMAGE);
  });

  it('puts a seat whose category is not in the active list after the ones that are', () => {
    const listings = [seat('cat-retired', [`${HUB_FILES}/old/hero.jpg`]), seat('cat-second', [`${HUB_FILES}/b/hero.jpg`])];
    expect(hubOgImage(cats, listings)).toBe(`${HUB_FILES}/b/hero.jpg`);
    expect(hubOgImage(cats, [seat('cat-retired', [`${HUB_FILES}/old/hero.jpg`])])).toBe(`${HUB_FILES}/old/hero.jpg`);
  });

  it('does not reorder the array it was given', () => {
    const listings = [seat('cat-third', ['c']), seat('cat-first', ['a'])];
    hubOgImage(cats, listings);
    expect(listings.map((l) => l.category_id)).toEqual(['cat-third', 'cat-first']);
  });
});

describe('listingShareImage', () => {
  it("is the listing's first photo", () => {
    expect(listingShareImage({ photo_urls: [`${HUB_FILES}/a/hero.jpg`, `${HUB_FILES}/a/second.jpg`] })).toBe(`${HUB_FILES}/a/hero.jpg`);
  });

  it('falls back to the site default when the listing has no photo', () => {
    expect(listingShareImage({ photo_urls: null })).toBe(DEFAULT_OG_IMAGE);
    expect(listingShareImage({ photo_urls: [] })).toBe(DEFAULT_OG_IMAGE);
    expect(listingShareImage({ photo_urls: [' '] })).toBe(DEFAULT_OG_IMAGE);
  });
});
