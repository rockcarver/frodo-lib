/**
 * Run tests
 *
 *        npm run test:only recordingSecrets
 *
 * Fails when a committed recording holds a token, a session value or a password
 * (utils/RecordingSecrets.ts says what those are) that is not listed in
 * test/recording-secrets-known.json. The list holds the old entries that were
 * recorded before record mode hid these values: their file, their id, their
 * order, the time they were recorded at and the kinds, never a value. Do not
 * add to it: record again with this version of the library. A new recording of
 * a listed entry has another time, so an old line never covers it.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { redactRecordedSecrets } from './utils/RecordingSecrets';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const RECORDINGS = path.join(SRC, 'test', 'mock-recordings');
const KNOWN = path.join(SRC, 'test', 'recording-secrets-known.json');

type Known = Record<string, Record<string, string[]>>;

/** One line for every value of the entries of a file that is not listed. */
function unlisted(file: string, entries: any[], known: Known): string[] {
  return entries.flatMap((entry) => {
    const key = `${entry._id}_${entry._order} ${entry.startedDateTime}`;
    const listed = known[file]?.[key] ?? [];
    return [...new Set(redactRecordedSecrets(entry))]
      .filter((kind) => !listed.includes(kind))
      .map((kind) => `${file} [${key}] ${kind}`);
  });
}

function recordings(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const found = path.join(folder, item.name);
    if (item.isDirectory()) return recordings(found);
    return found.endsWith('.har') ? [found] : [];
  });
}

describe('committed recordings', () => {
  const made = () => [
    {
      _id: 'made-up',
      _order: 0,
      startedDateTime: '2000-01-01T00:00:00.000Z',
      request: {
        url: 'https://openam-frodo-dev.forgeblocks.com/am/x',
        headers: [{ name: 'authorization', value: 'Bearer made-up-value' }],
      },
      response: { headers: [], content: {} },
    },
  ];
  const key = 'made-up_0 2000-01-01T00:00:00.000Z';
  const line = `a.har [${key}] request header authorization`;

  test('1: A new value is found, one that is listed for its entry is not', () => {
    const listed = { 'a.har': { [key]: ['request header authorization'] } };
    expect(unlisted('a.har', made(), {})).toEqual([line]);
    expect(unlisted('a.har', made(), listed)).toEqual([]);
    // a new recording of the same entry has another time
    const again = made();
    again[0].startedDateTime = '2001-01-01T00:00:00.000Z';
    expect(unlisted('a.har', again, listed)).toHaveLength(1);
  });

  test('2: No recording holds a token, a session value or a password that is not listed', () => {
    const known: Known = JSON.parse(fs.readFileSync(KNOWN, 'utf8'));
    const files = recordings(RECORDINGS);
    expect(files.length).toBeGreaterThan(1000);
    const found = files.flatMap((file) =>
      unlisted(
        path.relative(RECORDINGS, file).split(path.sep).join('/'),
        JSON.parse(fs.readFileSync(file, 'utf8')).log.entries,
        known
      )
    );
    expect(found).toEqual([]);
  }, 600000);
});
