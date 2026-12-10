import { jest } from '@jest/globals';
import StateImpl from '../shared/State';

const get = jest.fn<(...args: any[]) => Promise<any>>();
const actualBaseApi = await import('./BaseApi');
jest.unstable_mockModule('./BaseApi', () => ({
  ...actualBaseApi,
  generateAmApi: () => ({ get }),
}));

const { getOAuth2Clients } = await import('./OAuth2ClientApi');
const state = StateImpl({ host: 'https://example.invalid/am', realm: 'alpha' });

beforeEach(() => {
  get.mockReset().mockResolvedValue({
    data: { result: [], pagedResultsCookie: null },
  });
});

describe('getOAuth2Clients paging parameters', () => {
  it('keeps the legacy request when paging is not requested', async () => {
    await getOAuth2Clients({ state });
    expect(get).toHaveBeenCalledWith(
      'https://example.invalid/am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client?_queryFilter=true',
      { withCredentials: true }
    );
  });

  it('passes bounded page size and the opaque cookie to the HTTP params helper', async () => {
    await getOAuth2Clients({
      pageSize: 25,
      pageCookie: 'a+b/c==',
      state,
    });
    expect(get.mock.calls[0][1]).toEqual({
      withCredentials: true,
      params: { _pageSize: 25, _pagedResultsCookie: 'a+b/c==' },
    });
  });

  it.each([0, -1, 1001, 1.5, Number.NaN])(
    'rejects an unbounded or invalid page size %s',
    async (pageSize) => {
      await expect(getOAuth2Clients({ pageSize, state })).rejects.toThrow(
        'integer from 1 to 1000'
      );
      expect(get).not.toHaveBeenCalled();
    }
  );
});
