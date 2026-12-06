/**
 * Run tests
 *
 *        npm run test:only -- src/utils/FileSetPathUtils.goldenKeys
 *
 * The comparison key of two names that are one file on a file system that ignores case (`sameOnAnyFileSystem`) only
 * ever grows: it is made from the lower case form that it replaced, so no pair of names that was one name stops being one.
 * The file sets that the golden tests pin hold the names that a pull writes today; the key of each of their paths has to be
 * what it was, so that no export that exists reports a collision it did not report before.
 *
 * Hermetic: reads the golden folders of the repository, no network.
 */
import { readdirSync } from 'fs';
import { join, resolve } from 'path';
import { sameOnAnyFileSystem } from './FileSetPathUtils';

/** The key as it was before the full case folding: the lower case form of the name in the Unicode form NFC. */
const lowerCaseKey = (name: string): string =>
  name.toWellFormed().normalize('NFC').toLowerCase().normalize('NFC');

const goldenPaths = (): string[] => {
  const paths: string[] = [];
  const walk = (directory: string, relative: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const next = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(join(directory, entry.name), next);
      else paths.push(next);
    }
  };
  walk(resolve('src', 'test', 'golden'), '');
  return paths;
};

describe('sameOnAnyFileSystem on the paths of the golden file sets', () => {
  it('reads the golden folders: there are paths to check, and some have an upper case letter, a dash, a percent escape and a dot', () => {
    const paths = goldenPaths();

    expect(paths.length).toBeGreaterThan(50);
    expect(paths.some((path) => /[A-Z]/.test(path))).toBe(true);
    expect(paths.some((path) => path.includes('-'))).toBe(true);
    expect(paths.some((path) => path.includes('%'))).toBe(true);
    expect(paths.some((path) => path.endsWith('.json'))).toBe(true);
  });

  it('gives every path the key that the lower case form gave it', () => {
    const changed = goldenPaths().filter(
      (path) => sameOnAnyFileSystem(path) !== lowerCaseKey(path)
    );

    expect(changed).toEqual([]);
  });

  it('gives the paths that were two names two keys, and keeps them two', () => {
    const paths = goldenPaths();
    const oldKeys = new Set(paths.map(lowerCaseKey));
    const newKeys = new Set(paths.map(sameOnAnyFileSystem));

    expect(newKeys.size).toBe(oldKeys.size);
    expect(oldKeys.size).toBe(paths.length);
  });
});
