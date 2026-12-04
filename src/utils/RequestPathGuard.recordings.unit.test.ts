/**
 * Run tests
 *
 *        npm run test:only RequestPathGuard.recordings
 *
 * The request path guard must never refuse a request that the platform answered: it is run over the URL of every request in
 * every recording of the library. The recordings hold what was sent after the URL parser resolved it, so they cannot show a raw
 * `..`; the proof that the guard lets through every URL that the library builds is the run of the whole suite, which goes
 * through the real guard on the raw URLs (the recorded tests replay through the instances of `BaseApi`). The two together are
 * what the maintainers asked for: no valid id or configuration is refused. Unit test: it reads the recordings, no network.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRequestPath } from './RequestPathGuard';

const RECORDINGS = fileURLToPath(
  new URL('../test/mock-recordings', import.meta.url)
);

/** every `.har` file below a folder */
function harFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return harFiles(full);
    return entry.name.endsWith('.har') ? [full] : [];
  });
}

/** the URL of every request of a recording */
function urlsOf(file: string): string[] {
  const har = JSON.parse(readFileSync(file, 'utf8'));
  return (har?.log?.entries ?? [])
    .map((entry: { request?: { url?: unknown } }) => entry?.request?.url)
    .filter((url: unknown): url is string => typeof url === 'string');
}

describe('the request path guard over every recorded request of the library', () => {
  const files = harFiles(RECORDINGS);

  test('the recordings are found', () => {
    expect(files.length).toBeGreaterThan(1000);
    expect(statSync(files[0]).isFile()).toBe(true);
  });

  test('not one recorded request is refused', () => {
    let requests = 0;
    const refused: string[] = [];
    for (const file of files) {
      for (const url of urlsOf(file)) {
        requests++;
        const verdict = checkRequestPath(url);
        if (verdict) {
          refused.push(
            `${verdict.rule}${verdict.row ? `:${verdict.row}` : ''} ${new URL(url).pathname}`
          );
        }
      }
    }
    expect(requests).toBeGreaterThan(9000);
    expect(refused).toEqual([]);
  });

  test('the recordings hold the shapes that the rules must leave alone', () => {
    // a count of what the walk covered, so that a change of the rules that refuses a shape is a failing walk, not an empty one
    const shapes = {
      trailingSlash: 0,
      escapedBlank: 0,
      twoNameConfig: 0,
      encodedCimdId: 0,
    };
    for (const file of files) {
      for (const url of urlsOf(file)) {
        const pathname = new URL(url).pathname;
        if (pathname.endsWith('/')) shapes.trailingSlash++;
        if (/%20/.test(pathname)) shapes.escapedBlank++;
        if (/\/openidm\/config\/[^/]+\/[^/]+$/.test(pathname))
          shapes.twoNameConfig++;
        if (/\/CIMDProfile\/[^/]*%[0-9A-F]{2}/.test(pathname))
          shapes.encodedCimdId++;
      }
    }
    expect(shapes.trailingSlash).toBeGreaterThan(0);
    expect(shapes.escapedBlank).toBeGreaterThan(0);
    expect(shapes.twoNameConfig).toBeGreaterThan(100);
    expect(shapes.encodedCimdId).toBeGreaterThan(0);
  });
});
