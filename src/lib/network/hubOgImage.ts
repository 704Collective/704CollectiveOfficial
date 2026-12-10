import { DEFAULT_OG_IMAGE } from '../siteMetadata';
import type { NetworkCategory, NetworkListing } from './queries';

type Cat = Pick<NetworkCategory, 'id'>;
type Listing = Pick<NetworkListing, 'kind' | 'category_id' | 'photo_urls'>;

/**
 * Share image for a hub page: the first photo of the hub's first live seat, taking seats in
 * category order. `cats` must already be in display order (getHubCategories sorts by
 * sort_order, then label) and `listings` must be live rows only (getHubListings). A seat with
 * no photo is skipped; a hub with no usable seat photo gets the site default image.
 */
export function hubOgImage(cats: readonly Cat[], listings: readonly Listing[]): string {
  const rank = new Map(cats.map((c, i) => [c.id, i]));
  const order = (l: Listing) => rank.get(l.category_id) ?? Number.MAX_SAFE_INTEGER;
  const seats = listings.filter((l) => l.kind === 'seat').sort((a, b) => order(a) - order(b));
  for (const seat of seats) {
    const photo = seat.photo_urls?.[0]?.trim();
    if (photo) return photo;
  }
  return DEFAULT_OG_IMAGE;
}

/**
 * Share image for a listing page: its first photo, or the site default when it has none.
 * og:image and twitter:image both take this one value so the two can never disagree.
 */
export function listingShareImage(listing: Pick<NetworkListing, 'photo_urls'>): string {
  return listing.photo_urls?.[0]?.trim() || DEFAULT_OG_IMAGE;
}
