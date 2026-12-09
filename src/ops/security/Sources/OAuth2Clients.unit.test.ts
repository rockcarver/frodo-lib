import { jest } from '@jest/globals';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';

const getOAuth2Clients = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../../../api/OAuth2ClientApi', () => ({
  getOAuth2Clients,
}));

const { readOAuth2ClientPages, SecurityClientPaginationError } =
  await import('./OAuth2Clients');
const state = {} as State;

beforeEach(() => getOAuth2Clients.mockReset());

describe('security OAuth2 client pages', () => {
  it('requests each bounded page lazily with its actual opaque cookie', async () => {
    getOAuth2Clients.mockImplementation(async ({ pageCookie }) => ({
      result: [{ _id: pageCookie ? 'client-2' : 'client-1' }],
      pagedResultsCookie: pageCookie ? null : 'a+b/c==',
    }));
    const pages = readOAuth2ClientPages({ pageSize: 2, state });
    expect(getOAuth2Clients).not.toHaveBeenCalled();

    await expect(pages.next()).resolves.toMatchObject({
      value: [{ _id: 'client-1' }],
      done: false,
    });
    expect(getOAuth2Clients).toHaveBeenNthCalledWith(1, {
      pageSize: 2,
      pageCookie: undefined,
      state,
    });

    await expect(pages.next()).resolves.toMatchObject({
      value: [{ _id: 'client-2' }],
      done: false,
    });
    expect(getOAuth2Clients).toHaveBeenNthCalledWith(2, {
      pageSize: 2,
      pageCookie: 'a+b/c==',
      state,
    });
    await expect(pages.next()).resolves.toMatchObject({ done: true });
    expect(getOAuth2Clients).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good cookie and original cause when a later page fails', async () => {
    const cause = new Error('synthetic later-page failure');
    getOAuth2Clients
      .mockResolvedValueOnce({
        result: [{ _id: 'client-1' }],
        pagedResultsCookie: 'resume-after-first',
      })
      .mockRejectedValueOnce(cause);
    const pages = readOAuth2ClientPages({ state });
    await pages.next();

    let failure: unknown;
    try {
      await pages.next();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(SecurityClientPaginationError);
    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure).toMatchObject({
      lastGoodCookie: 'resume-after-first',
      originalErrors: [cause],
    });
    expect((failure as Error).message).not.toContain('resume-after-first');
  });

  it('refuses a non-consecutive repeated cookie instead of spinning forever', async () => {
    for (const pagedResultsCookie of ['cookie-1', 'cookie-2', 'cookie-1'])
      getOAuth2Clients.mockResolvedValueOnce({
        result: [],
        pagedResultsCookie,
      });
    const pages = readOAuth2ClientPages({ state });
    await pages.next();
    await pages.next();

    await expect(pages.next()).rejects.toMatchObject({
      lastGoodCookie: 'cookie-2',
      originalErrors: [
        expect.objectContaining({ message: expect.stringContaining('repeat') }),
      ],
    });
    expect(getOAuth2Clients).toHaveBeenCalledTimes(3);
  });
});
