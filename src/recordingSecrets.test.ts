/**
 * Run tests
 *
 *        npm run test:only recordingSecrets
 *
 * Fails when a committed recording holds a secret (utils/RecordingSecrets.ts says what those are). There are no exceptions:
 * a recording that holds one is recorded again with this version of the library.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { redactRecordedSecrets } from './utils/RecordingSecrets';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const RECORDINGS = path.join(SRC, 'test', 'mock-recordings');

/** One line for every kind of secret of an entry of a file: where it is, never a value. */
function secretsOf(file: string, entries: any[]): string[] {
  return entries.flatMap((entry) =>
    [...new Set(redactRecordedSecrets(entry))].map(
      (kind) =>
        `${file} [${entry._id}_${entry._order} ${entry.startedDateTime}] ${kind}`
    )
  );
}

function recordings(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const found = path.join(folder, item.name);
    if (item.isDirectory()) return recordings(found);
    return found.endsWith('.har') ? [found] : [];
  });
}

describe('committed recordings', () => {
  test('1: a value in a recording is found', () => {
    const made = [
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

    expect(secretsOf('a.har', made)).toEqual([
      'a.har [made-up_0 2000-01-01T00:00:00.000Z] request header authorization',
    ]);
  });

  test('2: no recording holds a secret', () => {
    const files = recordings(RECORDINGS);
    expect(files.length).toBeGreaterThan(1000);
    const found = files.flatMap((file) =>
      secretsOf(
        path.relative(RECORDINGS, file).split(path.sep).join('/'),
        JSON.parse(fs.readFileSync(file, 'utf8')).log.entries
      )
    );
    expect(found).toEqual([]);
  }, 600000);
});
