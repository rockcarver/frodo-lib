/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.namedLists
 *
 * The differential of the selection of one object in the pull and the push of the custom nodes, the endpoints, the schedules,
 * the locales and the internal roles, and in the push of the email templates: what they do when none is given. With the argument
 * left out, and with the argument given as `undefined`, they send the same requests in the same order, give the same file set,
 * the same owned folders, the same findings and the same outcomes as they did before they could take a selection. Each case is
 * pinned by a digest of everything that the call gave (every request with its body, every file with its bytes, every finding,
 * every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green. (The pull of
 * the email templates has had a `select`, a list of names, for longer, and is not part of this.)
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readerOf, restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  digestOf,
  listingTenant,
  NAMED_KEYS,
  NAMED_TYPES,
  pulledData,
  pushedData,
  roughFiles,
} from '../test/utils/NamedListsKit';

afterEach(restoreAdapter);

/** The objects of the tenant of a pull: good ones, and ones that cannot be written. */
function objectsOf(key: string): unknown[] {
  const type = NAMED_TYPES[key];
  return [
    type.tenant('zion'),
    type.tenant('matrix'),
    type.tenant('Matrix'),
    type.tenant('x', { _id: type.idOf('${ZION}') }),
    type.tenant('y', { _id: 7 }),
    ...(key === 'internal-roles'
      ? [type.tenant('bare', { privileges: [] })]
      : []),
    null,
  ];
}

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles
 * (and runs) on code that has no such argument too.
 */
const SELECT_UNDEFINED: object = { select: undefined };

const DIGESTS: Record<string, { pull: string; push: string }> = {
  'custom-nodes': {
    pull: 'e7c081cc0419d313cf9a2a99e1dbc24fa65f087f93087f134c0f1330e9c60f5d',
    push: '0a84cf008aa42225c52b6b1173f63f84e25100bf79bebbf247ec7ff369dcda89',
  },
  endpoints: {
    pull: 'f4c90811c56878f7f426e3d7b7c2be0c20b9a289ad31133fe1ed7f3e7779f1d2',
    push: '5b61646dcb543c1f7fa697a7af779b588c6e80fcdce0749db2aef5514dccb99e',
  },
  schedules: {
    pull: 'f1cb40ff6e00f6d51759ded200a0fe9311dec4ce17fdbb3cc76859db67f791bd',
    push: 'e0b518c4b70ce2724b266bb7a0eab650a44a57f8647768c066c884f1718b9cc7',
  },
  locales: {
    pull: '982e1ac3bfbcf614c5d78671ba83c466bff251a6a1273d03df7aea9c07f57cd4',
    push: 'db272e218a2e8845d756a5cf57b350c672adc14b736f7395887b32c313f9fd0b',
  },
  'internal-roles': {
    pull: '56248ed4fce13e78370e21c9ce029604612f6343f94e7e5c455761c6b60ff4d4',
    push: 'a9d69b1f99f5dd5e55f3cae1e82f90de2a9727532076fd93399f513f8b780218',
  },
  'email-templates': {
    pull: '70189a01c57df7a11eee9d6b0f026292fc651b04e9c299dd30eab8bb61c8746e',
    push: '1bf1380066a407c1fb1460a9c5cdc51ed2c2a6f557e59b958358ee0d48eacc08',
  },
};

describe.each(NAMED_KEYS)('%s without a selection', (key) => {
  const type = NAMED_TYPES[key];

  it.each([
    ['left out', {}],
    ['undefined', SELECT_UNDEFINED],
  ])('pulls as it did, `select` %s', async (_title, more) => {
    const tenant = listingTenant(objectsOf(key));

    const result = await type.pull({ ...more, state: tenant.state });

    expect(digestOf(pulledData(tenant, result))).toBe(DIGESTS[key].pull);
  });

  it.each([
    ['left out', {}],
    ['undefined', SELECT_UNDEFINED],
  ])('pushes as it did, `select` %s', async (_title, more) => {
    const tenant = listingTenant();

    const outcomes = await type.push({
      ...more,
      reader: readerOf(roughFiles(type)),
      state: tenant.state,
    });

    expect(digestOf(pushedData(tenant, outcomes))).toBe(DIGESTS[key].push);
  });
});
