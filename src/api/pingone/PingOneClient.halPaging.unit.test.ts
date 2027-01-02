/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/PingOneClient.halPaging.unit.test.ts
 *
 * `readAllHalPages()`'s own multi-page path, with an injected `fetchPage`:
 * no axios mock, no live environment needed. A single test environment is
 * unlikely to hold enough objects to actually page (`PLAN.md` P1-02), so
 * this is what proves the paging logic beyond the one page this spike's
 * recorded tests exercise live.
 */
import { jest } from '@jest/globals';
import { readAllHalPages } from './PingOneClient';

const credentials = {
  environmentId: 'env-1',
  region: 'US' as const,
  clientId: 'client-1',
  clientSecret: 'secret-1',
};

describe('readAllHalPages()', () => {
  test('1: a single page with no next link returns its items, with one fetch', async () => {
    const fetchPage = jest.fn().mockResolvedValueOnce({
      _embedded: { riskPredictors: [{ id: '1' }, { id: '2' }] },
      _links: { self: { href: 'https://api.pingone.com/v1/x' } },
    });
    const items = await readAllHalPages({
      credentials,
      startUrl: 'https://api.pingone.com/v1/x',
      embeddedKey: 'riskPredictors',
      fetchPage,
    });
    expect(items).toEqual([{ id: '1' }, { id: '2' }]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  test('2: follows next links across three pages, in order', async () => {
    const fetchPage = jest
      .fn()
      .mockResolvedValueOnce({
        _embedded: { riskPredictors: [{ id: '1' }] },
        _links: { next: { href: 'https://api.pingone.com/v1/x?page=2' } },
      })
      .mockResolvedValueOnce({
        _embedded: { riskPredictors: [{ id: '2' }] },
        _links: { next: { href: 'https://api.pingone.com/v1/x?page=3' } },
      })
      .mockResolvedValueOnce({
        _embedded: { riskPredictors: [{ id: '3' }] },
        _links: {},
      });
    const items = await readAllHalPages({
      credentials,
      startUrl: 'https://api.pingone.com/v1/x?page=1',
      embeddedKey: 'riskPredictors',
      fetchPage,
    });
    expect(items).toEqual([{ id: '1' }, { id: '2' }, { id: '3' }]);
    expect(fetchPage).toHaveBeenNthCalledWith(
      1,
      'https://api.pingone.com/v1/x?page=1'
    );
    expect(fetchPage).toHaveBeenNthCalledWith(
      2,
      'https://api.pingone.com/v1/x?page=2'
    );
    expect(fetchPage).toHaveBeenNthCalledWith(
      3,
      'https://api.pingone.com/v1/x?page=3'
    );
  });

  test('3: a page with no _embedded member for the key contributes no items', async () => {
    const fetchPage = jest.fn().mockResolvedValueOnce({ _links: {} });
    const items = await readAllHalPages({
      credentials,
      startUrl: 'https://api.pingone.com/v1/x',
      embeddedKey: 'riskPredictors',
      fetchPage,
    });
    expect(items).toEqual([]);
  });

  test('4: refuses to follow more than 1000 pages (a server that always repeats its own next link)', async () => {
    const fetchPage = jest.fn().mockResolvedValue({
      _embedded: { riskPredictors: [{ id: '1' }] },
      _links: { next: { href: 'https://api.pingone.com/v1/x?page=loop' } },
    });
    await expect(
      readAllHalPages({
        credentials,
        startUrl: 'https://api.pingone.com/v1/x?page=loop',
        embeddedKey: 'riskPredictors',
        fetchPage,
      })
    ).rejects.toThrow(/1000 pages/);
  });
});
