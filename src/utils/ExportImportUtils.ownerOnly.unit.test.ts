/**
 * Run tests
 *
 *        npm run test:only -- src/utils/ExportImportUtils.ownerOnly
 *
 * A file that the library writes with private key material or a secret value in it is readable by its owner only
 * (mode 0600). Every other file keeps the mode that the process gives a new file. All keys and values are made up and
 * are not keys of anything.
 *
 * Hermetic: writes to a temporary directory of its own. The mode of a file means nothing on Windows.
 */
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import State from '../shared/State';
import {
  appendTextToFile,
  saveJsonToFile,
  saveTextToFile,
} from './ExportImportUtils';

const state = State({});
const made = 'bWFkZS11cC1rZXktbWF0ZXJpYWwtbm90LWEta2V5';
const pem = (kind: string) =>
  `-----BEGIN ${kind}-----\n${made}\n-----END ${kind}-----\n`;
const onPosix = process.platform === 'win32' ? test.skip : test;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'frodo-owner-only-'));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

const mode = (file: string) => statSync(file).mode & 0o777;

/** The mode that the process gives a new file. */
function usualMode(): number {
  const file = join(folder, 'reference');
  writeFileSync(file, '');
  return mode(file);
}

const SECRET_DATA: [string, object][] = [
  ['a private JWK', { kty: 'RSA', n: made, e: 'AQAB', d: made }],
  ['a symmetric JWK', { kty: 'oct', k: made }],
  ['a post-quantum private JWK', { kty: 'AKP', pub: made, priv: made }],
  [
    'a post-quantum private key, written as text',
    { signing: JSON.stringify({ kty: 'AKP', pub: made, priv: made }) },
  ],
  [
    'a key set with a private key, written as text',
    { jwkSet: JSON.stringify({ keys: [{ kty: 'EC', d: made }] }) },
  ],
  ['a PEM private key', { key: pem('PRIVATE KEY') }],
  ['a PEM RSA private key', { key: pem('RSA PRIVATE KEY') }],
  [
    'the value of a secret',
    { secret: { 'esv-made-up': { _id: 'esv-made-up', activeValue: made } } },
  ],
  [
    'the encrypted value of a secret',
    { secret: { 'esv-made-up': { activeValue: { $crypto: {} } } } },
  ],
  ['an encrypted value', { password: { $crypto: { type: 'x-simple' } } }],
  [
    'the value of a secret inside a text that is JSON',
    { script: JSON.stringify({ activeValue: made }) },
  ],
];

const PLAIN_DATA: [string, object][] = [
  ['a public key set', { keys: [{ kty: 'RSA', n: made, e: 'AQAB' }] }],
  ['a certificate', { cert: pem('CERTIFICATE') }],
  [
    'a secret without its value',
    { secret: { 'esv-made-up': { activeValue: '', activeVersion: '1' } } },
  ],
  ['a member named d that is no key', { d: made, count: 3 }],
  ['a post-quantum public key', { kty: 'AKP', alg: 'ML-DSA-65', pub: made }],
  ['a member named priv that is no key', { priv: made, count: 3 }],
];

describe('a file with key material or a secret value in it', () => {
  onPosix.each(SECRET_DATA)('%s: owner only', (_name, data) => {
    const file = join(folder, 'sub', 'made-up.json');
    saveJsonToFile({ data, filename: file, includeMeta: false, state });

    expect(mode(file)).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(data);
  });

  onPosix('is tightened when the file is there already', () => {
    const file = join(folder, 'made-up.pem');
    writeFileSync(file, 'old');
    chmodSync(file, 0o644);

    saveTextToFile({ data: pem('PRIVATE KEY'), filename: file, state });

    expect(mode(file)).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toBe(pem('PRIVATE KEY'));
  });

  onPosix('is tightened when the text is appended to it', () => {
    const file = join(folder, 'output.json');
    appendTextToFile('first\n', file);
    chmodSync(file, 0o644);

    appendTextToFile(`{"kty":"RSA","d":"${made}"}\n`, file);

    expect(mode(file)).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toBe(
      `first\n{"kty":"RSA","d":"${made}"}\n`
    );
  });

  onPosix('leaves the mode of its folder alone', () => {
    const before = mode(folder);

    saveTextToFile({
      data: pem('PRIVATE KEY'),
      filename: join(folder, 'made-up.pem'),
      state,
    });

    expect(mode(folder)).toBe(before);
  });
});

describe('every other file', () => {
  onPosix.each(PLAIN_DATA)('%s: the usual mode', (_name, data) => {
    const file = join(folder, 'made-up.json');
    saveJsonToFile({ data, filename: file, includeMeta: false, state });

    expect(mode(file)).toBe(usualMode());
  });
});
