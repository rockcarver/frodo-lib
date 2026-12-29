/**
 * Run tests
 *
 *        npm run test:only Catalogue.identity
 *
 * The members of a customer layer that say what a check or a finding is (the id
 * and the family of a check, the type and the id of its subject, the namespace
 * of the layer, the ids that a layer switches off) are texts. A value of
 * another type that reads as a good text, such as a list of one, is refused,
 * and no value makes a load throw.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { checkOf, layerOf } from '../../test/utils/SecurityLevelsKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { loadSecurityCatalogue } from './Catalogue';
import Security from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCatalogueInput,
  SecurityCheck,
} from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const security = Security(state);
const bundled = loadSecurityCatalogue({ versions }).checks.length;

const check = (over: Record<string, unknown> = {}): SecurityCheck =>
  checkOf(over as Partial<SecurityCheck>);
const load = (
  layers: SecurityCatalogueInput[],
  mode: 'runtime' | 'author' = 'runtime'
) =>
  loadSecurityCatalogue({
    layers,
    versions,
    mode,
    allowCustomMitigations: true,
  });
const customIds = (result: { checks: SecurityCheck[] }) =>
  result.checks.filter((item) => item.origin === 'custom').map((c) => c.id);

/** Values that are no text; `toString` of the last is not a function, so that writing it out throws. */
const NOT_TEXT: [string, (good: string) => unknown][] = [
  ['a list of the text', (good) => [good]],
  ['a list of a list of the text', (good) => [[good]]],
  ['a number', () => 1.5],
  ['a truth value', () => true],
  ['an object', () => ({})],
  ['an object that cannot be written out', () => ({ toString: 1, valueOf: 1 })],
];

const expectRefused = async (
  layers: SecurityCatalogueInput[],
  sentence: string
) => {
  const runtime = load(layers);
  expect(customIds(runtime)).toEqual([]);
  expect(runtime.checks).toHaveLength(bundled);
  const said = [
    ...runtime.problems,
    ...runtime.notLoaded.map((entry) => entry.reason),
  ];
  expect(said.join('\n')).toContain(sentence);
  // what the result names is a text, as its type says
  for (const entry of runtime.notLoaded) expect(typeof entry.id).toBe('string');
  expect(load(layers, 'author').problems.join('\n')).toContain(sentence);
  const validation = await security.checks.validate({ versions, layers });
  expect(validation.ok).toBe(false);
  expect(validation.problems.join('\n')).toContain(sentence);
};

describe('the id of a check of a customer layer', () => {
  it.each(NOT_TEXT)('is refused when it is %s', async (_name, value) => {
    await expectRefused(
      [layerOf([check({ id: value('xx.grant') })])],
      'id must be a text'
    );
  });

  it.each(NOT_TEXT)(
    'is refused in a check file of one check when it is %s',
    async (_name, value) => {
      await expectRefused(
        [check({ id: value('xx.grant') })],
        'id must be a text'
      );
    }
  );

  it('does not define the id of an earlier layer a second time as a list', () => {
    const result = load([
      layerOf([check()], { catalogue: 'first' }),
      layerOf([check({ id: ['xx.grant'] })], { catalogue: 'second' }),
    ]);
    expect(customIds(result)).toEqual(['xx.grant']);
    expect(result.notLoaded).toEqual([
      expect.objectContaining({ id: '(no id)', layer: 'second' }),
    ]);
  });

  it('is not taken from a polluted Object.prototype', async () => {
    const without = check() as Partial<SecurityCheck>;
    delete without.id;
    await withPollutedPrototypes({ id: 'xx.grant' }, async () => {
      const result = load([layerOf([without])]);
      expect(customIds(result)).toEqual([]);
    });
  });
});

describe('the other members that say what a check or a finding is', () => {
  it.each(NOT_TEXT)('refuses a family that is %s', async (_name, value) => {
    await expectRefused(
      [layerOf([check({ family: value('XGR') })])],
      'family must contain three upper-case letters or digits'
    );
  });

  it.each(NOT_TEXT)(
    'refuses a subject type or id that is %s',
    async (_name, value) => {
      for (const subject of [
        { type: value('oauth2-client'), id: '{element._id}' },
        { type: 'oauth2-client', id: value('{element._id}') },
      ])
        await expectRefused(
          [layerOf([check({ subject })])],
          'subject type and id must be text'
        );
    }
  );

  it.each([...NOT_TEXT, ['a list of a bundled one', () => ['authn']] as const])(
    'refuses a namespace of a layer that is %s',
    async (_name, value) => {
      await expectRefused(
        [layerOf([check()], { namespace: value('xx') as never })],
        'cust: the namespace of a layer must be a text'
      );
    }
  );

  it.each(NOT_TEXT)(
    'switches nothing off for an entry of disable that is %s',
    (_name, value) => {
      const result = load([
        layerOf([check()], {
          disable: [value('xx.grant')] as never,
        } as Partial<SecurityCatalogueDocument>),
      ]);
      expect(result.problems).toEqual([
        'cust: disable must list the ids of checks as text',
      ]);
      expect(customIds(result)).toEqual(['xx.grant']);
      expect(result.disabled).toEqual([]);
    }
  );
});
