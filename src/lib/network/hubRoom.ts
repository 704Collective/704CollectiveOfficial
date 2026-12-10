import type { NetworkListing } from './queries';

/**
 * The categories a hub page may name publicly: only the ones a live seat currently holds, in
 * the order given. An active category with no live seat is left out, so the page never
 * advertises an empty seat. `listings` must be live rows only (getHubListings).
 */
export function categoriesWithLiveSeat<C extends { id: string }>(cats: readonly C[], listings: readonly Pick<NetworkListing, 'kind' | 'category_id'>[]): C[] {
  const held = new Set(listings.filter((l) => l.kind === 'seat').map((l) => l.category_id));
  return cats.filter((c) => held.has(c.id));
}
