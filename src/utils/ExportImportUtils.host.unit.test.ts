/**
 * Run tests
 *
 *        npm run test:only ExportImportUtils.host.unit
 *
 * `getMetadata` writes the host of the connection as `origin` into the
 * metadata of every export file, and an export file is made to be passed on. A
 * host that was typed with user info (`https://user:password@host/am`) must
 * not put the user name or the password there. A host without user info comes
 * out as it went in.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { inspect } from 'util';
import FrodoLib from '../lib/FrodoLib';
import { createEmailTemplateExportTemplate } from '../ops/EmailTemplateOps';
import { createRemoteProxyExportTemplate } from '../ops/RemoteProxyOps';
import StateImpl from '../shared/State';
import { leastCpuMilliseconds } from '../test/utils/CpuTime';
import { getMetadata, saveJsonToFile } from './ExportImportUtils';

const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

function stateWith(host: unknown) {
  return StateImpl({
    host: host as string,
    frodoVersion: '5.0.0-test',
    username: 'someone',
  });
}

/** Every way that the secret of a typed host can show up in a serialised result. */
function expectNoSecret(serialised: string) {
  for (const secret of [USER, PASSWORD]) {
    expect(serialised).not.toContain(secret);
    expect(serialised).not.toContain(encodeURIComponent(secret));
    expect(serialised).not.toContain(Buffer.from(secret).toString('base64'));
  }
  expect(serialised).not.toContain('%40');
}

let dir: string;
const savedHost = process.env.FRODO_HOST;
beforeAll(() => {
  dir = fs.mkdtempSync(join(tmpdir(), 'frodo-lib-host-'));
});
beforeEach(() => {
  delete process.env.FRODO_HOST;
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  if (savedHost === undefined) delete process.env.FRODO_HOST;
  else process.env.FRODO_HOST = savedHost;
});

const TYPED = [
  [
    'a user and a password',
    `https://${USER}:${PASSWORD}@openam-matrix.example.com/am`,
    'https://openam-matrix.example.com/am',
  ],
  [
    'an upper case scheme',
    `HTTPS://${USER}:${PASSWORD}@Openam-Matrix.Example.com/am`,
    'HTTPS://Openam-Matrix.Example.com/am',
  ],
  [
    'an at sign in the password',
    `https://${USER}:${PASSWORD}@x@openam-matrix.example.com/am`,
    'https://openam-matrix.example.com/am',
  ],
  [
    'only a user',
    `https://${USER}@openam-matrix.example.com/am`,
    'https://openam-matrix.example.com/am',
  ],
  [
    'an encoded password',
    `https://${USER}:${PASSWORD}%40x@openam-matrix.example.com/am`,
    'https://openam-matrix.example.com/am',
  ],
  [
    'no scheme',
    `//${USER}:${PASSWORD}@openam-matrix.example.com/am`,
    '//openam-matrix.example.com/am',
  ],
  [
    'an IPv6 address and a port',
    `https://${USER}:${PASSWORD}@[::1]:8443/am`,
    'https://[::1]:8443/am',
  ],
  [
    'three slashes, which a URL parser reads as two',
    `http:///${USER}:${PASSWORD}@openam-matrix.example.com/am`,
    'http:///openam-matrix.example.com/am',
  ],
  [
    'one slash',
    `https:/${USER}:${PASSWORD}@openam-matrix.example.com/am`,
    'https:/openam-matrix.example.com/am',
  ],
  [
    'a blank in front',
    ` https://${USER}:${PASSWORD}@openam-matrix.example.com/am`,
    ' https://openam-matrix.example.com/am',
  ],
] as const;

describe('the origin in the metadata of an export', () => {
  it.each(TYPED)(
    'holds nothing of the user info: %s',
    (_what, host, expectedOrigin) => {
      const state = stateWith(host);
      const meta = getMetadata({ state });
      expect(meta.origin).toBe(expectedOrigin);
      expectNoSecret(JSON.stringify(meta));
      expectNoSecret(inspect(meta, { depth: null }));
    }
  );

  it.each(TYPED)(
    'holds nothing of the user info in the file that is written: %s',
    (_what, host, expectedOrigin) => {
      const state = stateWith(host);
      const filename = join(dir, `out-${Math.random().toString(36)}.json`);
      saveJsonToFile({
        data: { meta: getMetadata({ state }), idm: { key: 'value' } },
        filename,
        includeMeta: true,
        state,
      });
      const bytes = fs.readFileSync(filename, 'utf8');
      expect(JSON.parse(bytes).meta.origin).toBe(expectedOrigin);
      expectNoSecret(bytes);
    }
  );

  it.each(TYPED)(
    'holds nothing of the user info in an export template: %s',
    (_what, host, expectedOrigin) => {
      const state = stateWith(host);
      for (const template of [
        createRemoteProxyExportTemplate({ state }),
        createEmailTemplateExportTemplate({ state }),
      ]) {
        expect(template.meta.origin).toBe(expectedOrigin);
        expectNoSecret(JSON.stringify(template));
      }
    }
  );

  it.each(TYPED)(
    'holds nothing of the user info through the facade: %s',
    (_what, host, expectedOrigin) => {
      const frodo = FrodoLib({ host: host as string });
      const meta = frodo.utils.getMetadata();
      expect(meta.origin).toBe(expectedOrigin);
      expectNoSecret(JSON.stringify(meta));
    }
  );

  it.each([
    'https://openam-matrix.example.com/am',
    'https://openam-matrix.example.com:8443/am',
    'https://openam-matrix.example.com',
    'https://openam-matrix.example.com/',
    'https://openam-matrix.example.com/am/',
    'HTTPS://Openam-Matrix.Example.com/AM',
    'http://localhost:8080/openam',
    'https://[::1]:8443/am',
    'openam-matrix.example.com/am',
    'https://openam-matrix.example.com/am/a@b',
  ])('keeps the host %j as it is', (host) => {
    expect(getMetadata({ state: stateWith(host) }).origin).toBe(host);
  });

  it('writes no origin for a state without a host, as before', () => {
    const meta = getMetadata({ state: stateWith(undefined) });
    expect(meta.origin).toBeUndefined();
    expect(JSON.parse(JSON.stringify(meta))).not.toHaveProperty('origin');
  });

  it('writes a value that is not text as it is, without throwing', () => {
    expect(getMetadata({ state: stateWith(42) }).origin).toBe(42);
  });

  it('is not slowed down by a host that holds a hundred thousand at signs', () => {
    const host = `https://${'@'.repeat(100_000)}${USER}:${PASSWORD}@openam-matrix.example.com/am`;
    const state = stateWith(host);
    expect(
      leastCpuMilliseconds(() => getMetadata({ state }), 500)
    ).toBeLessThan(500);
    expect(getMetadata({ state }).origin).toBe(
      'https://openam-matrix.example.com/am'
    );
    expectNoSecret(JSON.stringify(getMetadata({ state })));
  });
});
