import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchFeaturedScores,
  rankMatches,
  selectFeaturedMatches,
  type FeaturedMatch,
} from './score-client';

it('adds favorite team games beyond the five featured games without duplicating them', () => {
  const game: FeaturedMatch = {
    id: '0',
    date: '2026-12-02T12:00:00Z',
    state: 'pre',
    status: '',
    clock: '',
    league: 'لالیگا',
    home: { name: 'Other', logo: null, score: null },
    away: { name: 'Away', logo: null, score: null },
  };
  const matches = Array.from({ length: 7 }, (_, index) => ({
    ...game,
    id: String(index),
    home: { ...game.home, name: index === 6 ? 'FC Barcelona' : 'Other' },
  }));
  expect(selectFeaturedMatches(matches, ['Barcelona'], false).map((match) => match.id)).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '6',
  ]);
  expect(selectFeaturedMatches(matches, [], false)).toHaveLength(5);
  expect(selectFeaturedMatches(matches, ['Barcelona'], true)).toHaveLength(7);
});
afterEach(() => vi.unstubAllGlobals());
describe('featured score requests', () => {
  it('uses single-day requests instead of the rejected date range', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ ok: true, json: () => Promise.resolve({ events: [] }) });
    vi.stubGlobal('fetch', fetcher);
    const result = await fetchFeaturedScores('2026-10-14', new AbortController().signal);
    expect(result).toEqual({ matches: [], partial: false });
    expect(fetcher).toHaveBeenCalledTimes(14);
    for (const [url] of fetcher.mock.calls as [string][])
      expect(new URL(url).searchParams.get('dates')).toMatch(/^\d{8}$/);
  });
  it('keeps successful leagues when another league fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve({
          ok: !url.includes('/eng.1/'),
          status: 503,
          json: () => Promise.resolve({ events: [] }),
        }),
      ),
    );
    expect((await fetchFeaturedScores('2026-10-14', new AbortController().signal)).partial).toBe(
      true,
    );
  });
  it('reports failure when every source fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')));
    await expect(fetchFeaturedScores('2026-10-14', new AbortController().signal)).rejects.toThrow(
      'All leagues',
    );
  });
  it('limits simultaneous requests and does not start queued leagues after cancellation', async () => {
    const controller = new AbortController();
    let active = 0;
    let peak = 0;
    const release: (() => void)[] = [];
    const fetcher = vi.fn(() => {
      active++;
      peak = Math.max(peak, active);
      return new Promise<Response>((resolve) => {
        release.push(() => {
          active--;
          resolve(new Response(JSON.stringify({ events: [] }), { status: 200 }));
        });
      });
    });
    vi.stubGlobal('fetch', fetcher);
    const request = fetchFeaturedScores('2026-10-14', controller.signal);
    const failed = expect(request).rejects.toThrow('Aborted');
    expect(fetcher).toHaveBeenCalledTimes(4);
    controller.abort();
    release.forEach((finish) => finish());
    await failed;
    expect(peak).toBe(4);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('puts live games ahead of big-team scheduled games', () => {
    const match: FeaturedMatch = {
      id: '1',
      date: '2026-10-14T18:00:00Z',
      state: 'pre',
      status: 'STATUS_SCHEDULED',
      clock: '',
      league: 'لیگ برتر انگلیس',
      home: { name: 'Liverpool', logo: null, score: null },
      away: { name: 'Arsenal', logo: null, score: null },
    };
    expect(
      rankMatches(
        {
          ...match,
          state: 'in',
          home: { ...match.home, name: 'Other' },
          away: { ...match.away, name: 'Other' },
        },
        match,
      ),
    ).toBeLessThan(0);
  });
});
