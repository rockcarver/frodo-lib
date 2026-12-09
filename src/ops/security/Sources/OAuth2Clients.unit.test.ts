import { jest } from '@jest/globals';
import StateImpl, { type State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';

const getOAuth2Clients = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../../../api/OAuth2ClientApi', () => ({
  getOAuth2Clients,
}));

const {
  MAX_SECURITY_CLIENT_PAGES,
  readOAuth2ClientPages,
  SecurityClientPaginationError,
} = await import('./OAuth2Clients');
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

describe('security OAuth2 client pages: limits and unavailable realms', () => {
  it('stops after the page limit with the cookie to resume from', async () => {
    getOAuth2Clients.mockImplementation(async ({ pageCookie }) => ({
      result: [],
      pagedResultsCookie: `cookie-${Number((pageCookie ?? 'cookie-0').split('-')[1]) + 1}`,
    }));
    const pages = readOAuth2ClientPages({ state, maxPages: 3 });
    for (let page = 0; page < 3; page++) await pages.next();
    await expect(pages.next()).rejects.toMatchObject({
      lastGoodCookie: 'cookie-3',
      originalErrors: [
        expect.objectContaining({
          message: expect.stringContaining('more than 3 pages'),
        }),
      ],
    });
    expect(getOAuth2Clients).toHaveBeenCalledTimes(3);
  });

  it('has a default limit that a server cannot outrun', () => {
    expect(MAX_SECURITY_CLIENT_PAGES).toBe(1000);
  });

  it('reports the root realm of Cloud as not applicable when the first page is refused', async () => {
    const cloudRoot = StateImpl({
      deploymentType: 'cloud',
      realm: '/',
      host: 'https://example.invalid/am',
    });
    getOAuth2Clients.mockRejectedValue(
      Object.assign(new Error('refused'), { response: { status: 403 } })
    );
    await expect(
      readOAuth2ClientPages({ state: cloudRoot }).next()
    ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
  });

  it('keeps a refusal of a later page, and of the first page in another realm, a pagination failure', async () => {
    const cloudRoot = StateImpl({
      deploymentType: 'cloud',
      realm: '/',
      host: 'https://example.invalid/am',
    });
    const refused = Object.assign(new Error('refused'), {
      response: { status: 403 },
    });
    getOAuth2Clients
      .mockResolvedValueOnce({ result: [], pagedResultsCookie: 'next' })
      .mockRejectedValueOnce(refused);
    const later = readOAuth2ClientPages({ state: cloudRoot });
    await later.next();
    await expect(later.next()).rejects.toBeInstanceOf(
      SecurityClientPaginationError
    );
    const alpha = StateImpl({
      deploymentType: 'cloud',
      realm: 'alpha',
      host: 'https://example.invalid/am',
    });
    getOAuth2Clients.mockRejectedValueOnce(refused);
    await expect(
      readOAuth2ClientPages({ state: alpha }).next()
    ).rejects.toBeInstanceOf(SecurityClientPaginationError);
  });
});

describe('security OAuth2 client pages: answers that are not a page', () => {
  it.each([
    ['an empty text', ''],
    ['a login page', '<html><body>Login</body></html>'],
    ['null', null],
    ['undefined', undefined],
    ['a list', []],
    ['a number', 7],
    ['an empty object', {}],
    ['an object of something else', { name: 'x' }],
    ['a result that is a text', { result: 'x' }],
    ['a result that is an object', { result: {} }],
  ])('refuses %s as a page, with the cause', async (_name, answer) => {
    getOAuth2Clients.mockResolvedValue(answer);
    await expect(readOAuth2ClientPages({ state }).next()).rejects.toMatchObject(
      {
        message: 'Error reading security OAuth2 client pages',
        originalErrors: [
          expect.objectContaining({
            message: 'The answer is not a page of OAuth2 clients',
          }),
        ],
      }
    );
  });

  it('refuses a cookie that is not text', async () => {
    getOAuth2Clients.mockResolvedValue({ result: [], pagedResultsCookie: 7 });
    await expect(
      readOAuth2ClientPages({ state }).next()
    ).rejects.toBeInstanceOf(SecurityClientPaginationError);
  });
});
