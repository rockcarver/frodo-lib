/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.folderSpelling
 *
 * A folder that is spelled otherwise than a push reads it (`Steps` for `steps`) is the same folder for a disk that ignores
 * letter case, while a reader that takes a name as it is spelled says that it is not there. A push reports it and never
 * leaves its files out without a word (https://github.com/rockcarver/frodo-lib/issues/1435). The first folder of a path
 * cannot be looked up, because the root of a file set cannot be listed.
 *
 * Hermetic: the golden file sets, a tenant that is an axios adapter, a reader over memory.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { chainOf, restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  goldenFilesOf,
  PUSHED_TYPES,
  pushOfGolden,
} from '../test/utils/GoldenPushKit';

afterEach(restoreAdapter);

/** The files with the last name of a folder written in another case. */
function misspelled(
  files: Record<string, string>,
  folder: string
): Record<string, string> {
  const names = folder.split('/');
  const last = names.pop()!;
  const other = [
    ...names,
    last === last.toUpperCase() ? last.toLowerCase() : last.toUpperCase(),
  ].join('/');
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [
      path.startsWith(`${folder}/`)
        ? `${other}${path.slice(folder.length)}`
        : path,
      text,
    ])
  );
}

/**
 * The names of the folders that a push asks for by name. The folders that are named after a realm or an object are not here:
 * a push takes their names from a listing.
 */
const ASKED_BY_NAME = new Set([
  'AIAgent',
  'agents',
  'applications',
  'authorization',
  'CIMDProfile',
  'connectors',
  'COT',
  'hosted',
  'IdentityGatewayAgent',
  'J2EEAgent',
  'journeys',
  'mappings',
  'nodes',
  'OAuth2Client',
  'password-policy',
  'policies',
  'policy-sets',
  'rcs',
  'realm-config',
  'remote',
  'RemoteConsentAgent',
  'resource-types',
  'saml',
  'schema',
  'scripts',
  'scripts-config',
  'secret-mappings',
  'secrets',
  'services',
  'SoftwarePublisher',
  'steps',
  'themes',
  'TrustedJwtIssuer',
  'variables',
  'WebAgent',
  'workflows',
]);

/** Every folder of the files that a push asks for by name, but the first of each path. */
function foldersAskedByName(files: Record<string, string>): string[] {
  const folders = new Set<string>();
  for (const path of Object.keys(files)) {
    const names = path.split('/').slice(0, -1);
    for (let at = 2; at <= names.length; at++) {
      if (ASKED_BY_NAME.has(names[at - 1])) {
        folders.add(names.slice(0, at).join('/'));
      }
    }
  }
  return [...folders].sort();
}

/** A push, with a push that rejects as one that says what is wrong. */
async function push(
  type: string,
  files: Record<string, string>,
  env: Record<string, string>
): Promise<{ errors: string[]; writes: unknown[] }> {
  try {
    return await pushOfGolden(type, files, env);
  } catch (error) {
    return {
      errors: chainOf(error).map((each) => (each as Error).message),
      writes: [],
    };
  }
}

const sent = (writes: unknown[]) =>
  writes.map((write) => JSON.stringify(write)).sort();

describe('a push of a file set with a folder spelled otherwise', () => {
  it.each([
    ['variables', 'esvs/variables'],
    ['iga-workflows', 'iga/workflows/zion-grant/steps'],
    [
      'authz-policies',
      'realms/alpha/authorization/policy-sets/zion-policy-set/policies',
    ],
    ['managed-objects', 'managed-objects/zion_account/schema'],
  ])('%s: says so for %s', async (type, folder) => {
    const { files, env } = goldenFilesOf(type);

    const { errors } = await push(type, misspelled(files, folder), env);

    expect(errors.join('\n')).toContain('is spelled otherwise than');
  });

  // the rule of every type: what a misspelled folder holds is pushed as before, or the push says that something is wrong; it
  // never leaves it out without a word
  it.each(PUSHED_TYPES)(
    '%s: leaves nothing out without a word, whichever folder that it asks for is spelled otherwise',
    async (type) => {
      const { files, env } = goldenFilesOf(type);
      const whole = await pushOfGolden(type, files, env);
      const silent: string[] = [];

      for (const folder of foldersAskedByName(files)) {
        const { errors, writes } = await push(
          type,
          misspelled(files, folder),
          env
        );
        if (errors.length === 0) {
          const left = sent(writes);
          const lost = sent(whole.writes).filter((write) => {
            const at = left.indexOf(write);
            if (at >= 0) left.splice(at, 1);
            return at < 0;
          });
          if (lost.length > 0) silent.push(folder);
        }
      }

      expect(silent).toEqual([]);
    }
  );
});
