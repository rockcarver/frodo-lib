/**
 * Run tests
 *
 *        npm run test:only ConnectionProfileOps.hostUserInfo
 *
 * A host may be typed with user information
 * (`https://user:password@host/am`), and an earlier save keeps it in the name
 * of a connection profile. A message that names the host or the profiles holds
 * neither the user name nor the password.
 */
import fs from 'fs';
import { resolve } from 'path';
// the facade first: the operations import each other in a cycle that only it enters in the right order
import '../lib/FrodoLib';
import StateImpl from '../shared/State';
import { getConnectionProfileByHost } from './ConnectionProfileOps';

const TMP_DIR = resolve(
  '.',
  'test',
  'fs_tmp',
  'ConnectionProfileOps.hostUserInfo'
);
const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

describe('messages of the connection profiles with a typed user and password', () => {
  const path = resolve(TMP_DIR, 'Connections.json');
  const state = StateImpl({});
  state.setConnectionProfilesPath(path);
  state.setMasterKeyPath(resolve(TMP_DIR, 'masterkey.key'));

  beforeAll(() => {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    fs.writeFileSync(
      path,
      JSON.stringify({
        [`https://${USER}:${PASSWORD}@openam-zion.example.com/am`]: {},
        [`https://${USER}:${PASSWORD}@openam-matrix.example.com/am`]: {},
      })
    );
  });

  afterAll(() => {
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  const messageOf = async (host: string): Promise<string> => {
    try {
      await getConnectionProfileByHost({ host, state });
    } catch (error) {
      return (error as Error).message;
    }
    throw new Error('no error');
  };

  test('the debug dump of a profile holds no user name of its hosts', async () => {
    const lines: string[] = [];
    const debugged = StateImpl({});
    debugged.setConnectionProfilesPath(resolve(TMP_DIR, 'Dump.json'));
    debugged.setMasterKeyPath(resolve(TMP_DIR, 'masterkey.key'));
    debugged.setDebugHandler((message) => lines.push(String(message)));
    fs.writeFileSync(
      resolve(TMP_DIR, 'Dump.json'),
      JSON.stringify({
        [`https://${USER}:${PASSWORD}@openam-zion.example.com/am`]: {
          idmHost: `https://${USER}:${PASSWORD}@idm-zion.example.com/openidm`,
        },
      })
    );

    await getConnectionProfileByHost({ host: 'zion', state: debugged });

    const dump = lines.join('\n');
    expect(dump).toContain('https://idm-zion.example.com/openidm');
    expect(dump).not.toContain(PASSWORD);
    expect(dump).not.toContain(USER);
  });

  test.each([
    [
      'no profile for the typed host',
      `https://${USER}:${PASSWORD}@openam-nowhere.example.com/am`,
      "No connection profile found matching 'https://openam-nowhere.example.com/am'",
    ],
    [
      'two profiles for a part of the host',
      'example.com',
      '  - https://openam-zion.example.com/am\n  - https://openam-matrix.example.com/am',
    ],
  ])('%s', async (_what, host, expected) => {
    const message = await messageOf(host);
    expect(message).toContain(expected);
    expect(message).not.toContain(PASSWORD);
    expect(message).not.toContain(USER);
  });
});
