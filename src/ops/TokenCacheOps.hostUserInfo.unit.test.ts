/**
 * Run tests
 *
 *        npm run test:only TokenCacheOps.hostUserInfo
 *
 * A host may be typed with user information
 * (`https://user:password@host/am`). The token cache is a file on disk that
 * holds the token encrypted and the host as plain text, so the user
 * information must reach neither the entry nor the list of the cached
 * sessions. Real file I/O against a scratch directory, as
 * TokenCacheOps.entries.unit.test.ts.
 */
import fs from 'fs';
import { join, resolve } from 'path';
import { v5 as uuidv5 } from 'uuid';
import StateImpl from '../shared/State';
import {
  deleteHostTokens,
  getTokenCacheDir,
  initTokenCache,
  listCachedSessions,
  purge,
  readToken,
  saveToken,
} from './TokenCacheOps';

const TMP_DIR = resolve('.', 'test', 'fs_tmp', 'TokenCacheOps.hostUserInfo');
const PLAIN = 'https://openam-zion.example.com/am';
const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

const TYPED: Array<[string, string, string]> = [
  [
    'a user and a password',
    `https://${USER}:${PASSWORD}@openam-zion.example.com/am`,
    PLAIN,
  ],
  [
    'an at sign in the password',
    `https://${USER}:p@${PASSWORD}@openam-zion.example.com/am`,
    PLAIN,
  ],
  [
    'an upper-case scheme',
    `HTTPS://${USER}:${PASSWORD}@openam-zion.example.com/am`,
    'HTTPS://openam-zion.example.com/am',
  ],
];

function stateFor(cachePath: string, host: string) {
  const state = StateImpl({ host });
  state.setTokenCachePath(cachePath);
  state.setMasterKeyPath(resolve(TMP_DIR, 'masterkey.key'));
  state.setUsername('someone');
  state.setPassword('password');
  return state;
}

function newCachePath(): string {
  return resolve(TMP_DIR, `${Math.random()}.TokenCache.json`);
}

const session = () =>
  ({
    tokenId: 'session-value',
    successUrl: '',
    realm: '/',
    expires: Date.now() + 60_000,
  }) as any;

function directoryOf(cachePath: string): string {
  return getTokenCacheDir({ state: stateFor(cachePath, PLAIN) });
}

function entries(cachePath: string): { name: string; text: string }[] {
  const directory = directoryOf(cachePath);
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      name,
      text: fs.readFileSync(join(directory, name), 'utf8'),
    }));
}

describe('token cache: a host with user information', () => {
  beforeAll(() => {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    fs.writeFileSync(resolve(TMP_DIR, 'masterkey.key'), 'test-master-key');
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  test.each(TYPED)(
    'the entry and the list hold none of it: %s',
    async (_what, typed, host) => {
      const cachePath = newCachePath();
      const state = stateFor(cachePath, typed);
      initTokenCache({ state });
      expect(
        await saveToken({ tokenType: 'userSession', token: session(), state })
      ).toBe(true);
      const [entry, ...others] = entries(cachePath);
      expect(others).toHaveLength(0);
      expect(JSON.parse(entry.text).host).toBe(host);
      expect(entry.text).not.toContain(PASSWORD);
      expect(entry.text).not.toContain(USER);
      expect(listCachedSessions({ state }).map((s) => s.host)).toEqual([host]);
      // the same host typed again, and typed without the user information, finds it
      for (const other of [typed, host]) {
        await expect(
          readToken({
            tokenType: 'userSession',
            state: stateFor(cachePath, other),
          })
        ).resolves.toMatchObject({ tokenId: 'session-value' });
      }
    }
  );

  test.each(TYPED)(
    'its sessions are deleted by the host with or without it: %s',
    async (_what, typed, host) => {
      for (const named of [typed, host]) {
        const cachePath = newCachePath();
        const state = stateFor(cachePath, typed);
        initTokenCache({ state });
        await saveToken({ tokenType: 'userSession', token: session(), state });
        expect(deleteHostTokens({ host: named, state })).toBe(true);
        expect(entries(cachePath)).toHaveLength(0);
      }
    }
  );

  test('a host without user information is kept byte for byte', async () => {
    const cachePath = newCachePath();
    const host = 'https://openam-zion.example.com:8443/am/?a=b@c';
    const state = stateFor(cachePath, host);
    initTokenCache({ state });
    await saveToken({ tokenType: 'userSession', token: session(), state });
    const [entry] = entries(cachePath);
    expect(JSON.parse(entry.text).host).toBe(host);
    expect(entry.name.startsWith(uuidv5(host, uuidv5.URL))).toBe(true);
  });

  describe('an entry that an earlier version wrote with user information', () => {
    const typed = TYPED[0][1];

    /** The entry as an earlier version wrote it: the typed host in the file and in the name. */
    async function oldEntry(cachePath: string): Promise<void> {
      const state = stateFor(cachePath, typed);
      initTokenCache({ state });
      await saveToken({ tokenType: 'userSession', token: session(), state });
      const directory = directoryOf(cachePath);
      const [{ name, text }] = entries(cachePath);
      fs.rmSync(join(directory, name));
      const oldName = name.replace(
        name.slice(0, 36),
        uuidv5(typed, uuidv5.URL)
      );
      fs.writeFileSync(
        join(directory, oldName),
        JSON.stringify({ ...JSON.parse(text), host: typed })
      );
    }

    test('is listed without it', async () => {
      const cachePath = newCachePath();
      await oldEntry(cachePath);
      expect(
        listCachedSessions({ state: stateFor(cachePath, PLAIN) }).map(
          (s) => s.host
        )
      ).toEqual([PLAIN]);
    });

    test.each([
      ['the start', initTokenCache],
      ['a purge', purge],
    ])('is removed at %s, and the others stay', async (_what, run) => {
      const cachePath = newCachePath();
      await oldEntry(cachePath);
      const other = stateFor(cachePath, 'https://openam-matrix.example.com/am');
      await saveToken({
        tokenType: 'userSession',
        token: session(),
        state: other,
      });
      run({ state: stateFor(cachePath, PLAIN) });
      const left = entries(cachePath);
      expect(left.map((entry) => JSON.parse(entry.text).host)).toEqual([
        'https://openam-matrix.example.com/am',
      ]);
    });
  });
});
