/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.configEntities
 *
 * The differential of the selection of one object in the pull and the push of the organization privileges, the secret
 * mappings, the remote proxies, the connector definitions, the connector mappings and the managed objects: what they do when
 * none is given. With the argument left out, and with the argument given as `undefined`, they send the same requests in the same
 * order, give the same file set, the same owned folders, the same findings and the same outcomes as they did before they could
 * take a selection. Each case is pinned by a digest of everything that the call gave (every request with its body, every file
 * with its bytes, every finding, every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green. (A script
 * reference that leaves its folder is refused now and was sent before, so no file here holds one.)
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import {
  CONFIG_LIST_KEYS,
  CONFIG_LIST_TYPES,
  roughConfigFiles,
} from '../test/utils/ConfigListsKit';
import { readerOf, restoreAdapter } from '../test/utils/FileSetTestKit';
import { digestOf, pulledData, pushedData } from '../test/utils/NamedListsKit';

afterEach(restoreAdapter);

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles
 * (and runs) on code that has no such argument too.
 */
const SELECT_UNDEFINED: object = { select: undefined };

/** The names of the objects of the tenant of a pull: good ones, and two whose names differ only in case. */
const NAMES = ['zion', 'matrix', 'Matrix'];

/** What the tenant holds besides, which cannot be written. */
const EXTRA: Record<string, unknown[]> = {
  'org-privileges': [],
  'secret-mappings': [{ _id: 'a/b', secretId: 'a/b' }, { _id: 7 }],
  'remote-proxies': [{ _id: 'external.idm/a b' }, { _id: 7 }, null],
  'connector-definitions': [
    { _id: 'provisioner.openicf/a/b' },
    { _id: 'provisioner.openicf/${ZION}' },
  ],
  'connector-mappings': [{ name: 7 }, null],
  'managed-objects': [{ name: 'a/b' }, {}],
};

const DIGESTS: Record<string, { pull: string; push: string }> = {
  'org-privileges': {
    pull: '2552c9c87a8d9cbdd5f7164d83dcece560e92189972f568b1814ac0c436eb465',
    push: 'd26cb8b241eb61ed06536c3ee4a4b2a6d62e1eeddc09af20be24fe407ac3532a',
  },
  'secret-mappings': {
    pull: 'ac5c9c7d0389e3d9d8479013bbf49e9e1d37b1a5874edc797dc0d2e5bf27ba9a',
    push: '289c6e31631c777a584bf75ca342e157e44d3df62d92107fd2063dedf3d302be',
  },
  'remote-proxies': {
    pull: 'b57350fcc072a497a42a23fc07ce39a07aaa575ff775b6da1e4878d3774576e3',
    push: '6f05f21db4bc0efaa45f2a3b0804c7ea898561e56b01b5f1744ad72c651093da',
  },
  'connector-definitions': {
    pull: 'f2fa4eb461a4e2303105f61eae6dff1f93c172480da737da7d3088141e0aa405',
    push: '679cbcc3a0ebd955c950a7689f5248aee3b372d094fc85bcadb100312a237549',
  },
  'connector-mappings': {
    pull: 'c5952402ee8d8b8036e79f96a46fbc6216e450e157a71f003f8564afb89d057c',
    push: 'ae37569af7fa26bf53c7d305359b63ba98ecb18f21d412e461e1742156500472',
  },
  'managed-objects': {
    pull: '53c77d46abe6a64164b812c0398fabd766d1b603b71b8905b630cfa9aad02880',
    push: 'f9e6b5658ca1ee2ffeff6adf73012c792012b9c5d68e7bceef357cdc5d3335a6',
  },
};

describe.each(CONFIG_LIST_KEYS)('%s without a selection', (key) => {
  const type = CONFIG_LIST_TYPES[key];

  it.each([
    ['left out', {}],
    ['undefined', SELECT_UNDEFINED],
  ])('pulls as it did, `select` %s', async (_title, more) => {
    const tenant = type.tenant(NAMES, EXTRA[key]);

    const result = await type.pull({ ...more, state: tenant.state });

    expect(result.fileSet.files.length).toBeGreaterThan(1);
    expect(digestOf(pulledData(tenant, result))).toBe(DIGESTS[key].pull);
  });

  it.each([
    ['left out', {}],
    ['undefined', SELECT_UNDEFINED],
  ])('pushes as it did, `select` %s', async (_title, more) => {
    const tenant = type.tenant(NAMES);

    const outcomes = await type.push({
      ...more,
      reader: readerOf(roughConfigFiles(type)),
      state: tenant.state,
    });

    expect(type.written(tenant.requests())).toContain('zion');
    expect(digestOf(pushedData(tenant, outcomes))).toBe(DIGESTS[key].push);
  });
});
