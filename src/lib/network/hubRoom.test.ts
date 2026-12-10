import { describe, expect, it } from 'vitest';
import { categoriesWithLiveSeat } from './hubRoom';

const cats = [{ id: 'a', label: 'Movers' }, { id: 'b', label: 'Real estate' }, { id: 'c', label: 'Mortgage' }];
const seat = (category_id: string) => ({ kind: 'seat' as const, category_id });
const spotlight = (category_id: string) => ({ kind: 'spotlight' as const, category_id });

describe('categoriesWithLiveSeat', () => {
  it('keeps only categories a live seat holds, in the order given', () => {
    expect(categoriesWithLiveSeat(cats, [seat('c'), seat('a')]).map((c) => c.label)).toEqual(['Movers', 'Mortgage']);
  });

  it('drops an active category with no live seat', () => {
    expect(categoriesWithLiveSeat(cats, [seat('a')]).map((c) => c.label)).toEqual(['Movers']);
    expect(categoriesWithLiveSeat(cats, [])).toEqual([]);
  });

  it('does not treat a spotlight as a seat', () => {
    expect(categoriesWithLiveSeat(cats, [spotlight('b'), seat('a')]).map((c) => c.label)).toEqual(['Movers']);
  });
});
