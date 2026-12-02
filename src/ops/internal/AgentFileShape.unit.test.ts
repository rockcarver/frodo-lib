/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/AgentFileShape
 *
 * The one function that every writer of agent files uses: a property that is set on the object becomes its plain value; an unset,
 * an inherited and a null property are left out; the input is never changed. The by-id read of AM is the writable shape and the
 * list read is plain with null for what is not set; both must give the same file (the shapes below are the ones of the recordings
 * of a CIMD profile, with sample names). This is the port of the tests of the module that the command line keeps for the
 * applications. Hermetic: made-up objects, no tenant, no file.
 */
import { importSpecifiersOf } from '../../test/exportFileFormat/importsOf';
import {
  agentFolderOf,
  declaredAgentType,
  plainObjects,
  plainOverrides,
  plainRealmOverrides,
  selectedIds,
  toPlainShape,
  withoutOperationalAttributes,
} from './AgentFileShape';
import { type RealmOverrides } from './FileSetEngine';

const set = (value: unknown) => ({ inherited: false, value });
const unset = () => ({ inherited: false });
const inherited = (value: unknown) => ({ inherited: true, value });

describe('toPlainShape: a pulled object', () => {
  it('writes a property that is set on the object as its value', () => {
    const { value, leftOut } = toPlainShape({
      _id: 'zion-agents',
      cimdConfig: {
        cimdClientIdUrlPatterns: set(['https://zion.example.com/*']),
        ssrfProtection: set(true),
      },
    });
    expect(value).toEqual({
      _id: 'zion-agents',
      cimdConfig: {
        cimdClientIdUrlPatterns: ['https://zion.example.com/*'],
        ssrfProtection: true,
      },
    });
    expect(leftOut).toBe(0);
  });

  it('leaves out an unset property and counts it', () => {
    const { value, leftOut } = toPlainShape({
      group: { kept: set('a'), gone: unset(), alsoGone: unset() },
    });
    expect(value).toEqual({ group: { kept: 'a' } });
    expect(leftOut).toBe(2);
  });

  it('leaves out an inherited property and counts it', () => {
    const { value, leftOut } = toPlainShape({
      group: { local: set('x'), fromGroup: inherited('default') },
    });
    expect(value).toEqual({ group: { local: 'x' } });
    expect(leftOut).toBe(1);
  });

  it('treats a wrapper with a null value as unset', () => {
    const { value, leftOut } = toPlainShape({
      group: { a: { inherited: false, value: null }, b: set(0) },
    });
    expect(value).toEqual({ group: { b: 0 } });
    expect(leftOut).toBe(1);
  });

  it('keeps false, 0, the empty string and the empty array: they are set values', () => {
    const { value, leftOut } = toPlainShape({
      group: { f: set(false), z: set(0), s: set(''), a: set([]) },
    });
    expect(value).toEqual({ group: { f: false, z: 0, s: '', a: [] } });
    expect(leftOut).toBe(0);
  });

  it('keeps a group as an empty object when all its members were left out', () => {
    const { value, leftOut } = toPlainShape({
      emptied: { a: unset(), b: inherited(1) },
      other: { c: set(1) },
    });
    expect(value).toEqual({ emptied: {}, other: { c: 1 } });
    expect(leftOut).toBe(2);
  });

  it('walks arrays and unwraps what is in them', () => {
    const { value, leftOut } = toPlainShape({
      list: set([{ id: set('a') }, { id: set('b'), note: unset() }]),
    });
    expect(value).toEqual({ list: [{ id: 'a' }, { id: 'b' }] });
    expect(leftOut).toBe(1);
  });

  it('unwraps a wrapper inside the value that it keeps', () => {
    const { value } = toPlainShape({
      outer: set({ inner: set('x'), gone: unset() }),
    });
    expect(value).toEqual({ outer: { inner: 'x' } });
  });

  it('does not take an object that has a member called inherited for a wrapper', () => {
    const object = {
      settings: { inherited: true, name: 'kept', value: 3 },
      notBoolean: { inherited: 'yes', value: 1 },
      onlyValue: { value: 5 },
    };
    const { value, leftOut } = toPlainShape(object);
    expect(value).toEqual(object);
    expect(leftOut).toBe(0);
  });

  it('is strict about a bare value: { value } is not a wrapper in a pulled object', () => {
    const { value } = toPlainShape({ map: { value: 'x' } });
    expect(value).toEqual({ map: { value: 'x' } });
  });

  it('leaves out a null property, as the list read answers it for what is not set', () => {
    const { value, leftOut } = toPlainShape({
      _id: 'x',
      sectorIdentifierUri: null,
      group: { jwksUri: null, kept: 'y' },
    });
    expect(value).toEqual({ _id: 'x', group: { kept: 'y' } });
    expect(leftOut).toBe(2);
  });

  it('keeps a null element of an array: a position means something', () => {
    const { value, leftOut } = toPlainShape({ list: [null, 'a'] });
    expect(value).toEqual({ list: [null, 'a'] });
    expect(leftOut).toBe(0);
  });

  it('does not change its input', () => {
    const input = {
      _id: 'x',
      group: { a: set([1, 2]), b: unset(), c: inherited('d') },
      list: [set('e')],
    };
    const before = JSON.stringify(input);
    const { value } = toPlainShape(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(value).not.toBe(input);
    expect(value.group).not.toBe(input.group);
  });

  it('answers an empty object for an empty object', () => {
    expect(toPlainShape({})).toEqual({ value: {}, leftOut: 0 });
  });
});

describe('toPlainShape: the single read and the list read give the same file', () => {
  // the shapes of one CIMD profile: the by-id read (writable shape, unset as { inherited: false }) and the list item (plain,
  // null for what is not set)
  const byId = {
    _id: 'FrodoTest CIMD id [x]^|é$&=:@~.',
    _rev: '2',
    _type: { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
    cimdConfig: {
      cimdClientIdUrlPatterns: set(['https://zion.example.com/*']),
      cimdMetadataDenyList: set(['redirect_uris']),
      ssrfProtection: set(true),
    },
    coreOAuth2ClientConfig: {
      status: set('Active'),
      scopes: set([]),
      defaultScopes: unset(),
    },
    signEncOAuth2ClientConfig: {
      jwkSet: unset(),
      jwksUri: { inherited: false, value: null },
      userinfoSignedResponseAlg: unset(),
    },
  };
  const listItem = {
    _id: 'FrodoTest CIMD id [x]^|é$&=:@~.',
    _rev: '2',
    _type: { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
    cimdConfig: {
      cimdClientIdUrlPatterns: ['https://zion.example.com/*'],
      cimdMetadataDenyList: ['redirect_uris'],
      ssrfProtection: true,
    },
    coreOAuth2ClientConfig: {
      status: 'Active',
      scopes: [],
      defaultScopes: null,
    },
    signEncOAuth2ClientConfig: {
      jwkSet: null,
      jwksUri: null,
      userinfoSignedResponseAlg: null,
    },
  };

  it('writes the same bytes for both answers', () => {
    const a = toPlainShape(byId).value;
    const b = toPlainShape(listItem).value;
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('counts the same four properties for both answers, which say "not set" in two ways', () => {
    expect(toPlainShape(byId).leftOut).toBe(4);
    expect(toPlainShape(listItem).leftOut).toBe(4);
  });
});

describe('plainOverrides: overrides written for the wrapped files', () => {
  it('reads { value } as the value (the help of the first 5.0.0 prereleases)', () => {
    expect(
      plainOverrides({
        cimdConfig: {
          cimdClientIdUrlPatterns: { value: ['https://${HOST}/*'] },
        },
      })
    ).toEqual({
      cimdConfig: { cimdClientIdUrlPatterns: ['https://${HOST}/*'] },
    });
  });

  it('reads { inherited: false, value } as the value', () => {
    expect(
      plainOverrides({ jwksUri: { inherited: false, value: '${JWKS_URI}' } })
    ).toEqual({ jwksUri: '${JWKS_URI}' });
  });

  it('leaves a plain override alone', () => {
    const plain = { userpassword: '${MY_AGENT_PASSWORD}', nested: { a: 1 } };
    expect(plainOverrides(plain)).toEqual(plain);
  });

  it('does not leave out a null that a person wrote', () => {
    expect(plainOverrides({ note: null })).toEqual({ note: null });
  });

  it('drops an override that is an unset or an inherited wrapper: it sets nothing', () => {
    expect(plainOverrides({ a: { inherited: false }, b: 'x' })).toEqual({
      b: 'x',
    });
  });

  it('does not change the overrides object', () => {
    const overrides = { a: { value: 1 }, b: { c: { value: 2 } } };
    const before = JSON.stringify(overrides);
    plainOverrides(overrides);
    expect(JSON.stringify(overrides)).toBe(before);
  });
});

describe('plainRealmOverrides: the overrides of every realm', () => {
  it('reads the overrides of each entry as plain, and keeps an entry that has none, so that it still names its object', () => {
    const overrides: RealmOverrides = {
      alpha: [
        { id: 'zion', overrides: { jwksUri: { value: 'https://x.example' } } },
        { id: 'neo' },
      ],
      bravo: [],
    };
    const before = JSON.stringify(overrides);

    expect(plainRealmOverrides(overrides)).toEqual({
      alpha: [
        { id: 'zion', overrides: { jwksUri: 'https://x.example' } },
        { id: 'neo' },
      ],
      bravo: [],
    });
    expect(JSON.stringify(overrides)).toBe(before);
  });

  it('gives nothing for no overrides', () => {
    expect(plainRealmOverrides(undefined)).toBeUndefined();
  });
});

describe('agentFolderOf', () => {
  it('is the folder of the files of one agent type in one realm', () => {
    expect(agentFolderOf('alpha', 'CIMDProfile')).toBe(
      'realms/alpha/realm-config/agents/CIMDProfile'
    );
    expect(agentFolderOf('root', '2.2_Agent')).toBe(
      'realms/root/realm-config/agents/2.2_Agent'
    );
  });
});

describe('selectedIds: the ids that a selection names for a realm', () => {
  it('is nothing when there is no selection: every object is read', () => {
    expect(selectedIds(undefined, 'alpha')).toBeUndefined();
  });

  it('is the ids of the realm without repeats, and none for a realm that the selection does not name', () => {
    const select = { alpha: ['a', 'b', 'a'], bravo: [] };
    expect(selectedIds(select, 'alpha')).toEqual(['a', 'b']);
    expect(selectedIds(select, 'bravo')).toEqual([]);
    expect(selectedIds(select, 'charlie')).toEqual([]);
  });

  it('does not take a name that every object has for a realm that the selection names', () => {
    expect(selectedIds({ alpha: ['a'] }, 'constructor')).toEqual([]);
    expect(selectedIds({ alpha: ['a'] }, 'toString')).toEqual([]);
    expect(selectedIds({ alpha: ['a'] }, '__proto__')).toEqual([]);
  });

  it('is nothing for a realm whose entry is not a list', () => {
    expect(selectedIds({ alpha: 'a' as never }, 'alpha')).toEqual([]);
  });
});

describe('plainObjects', () => {
  it('turns every object into the plain shape and leaves an entry that is not an object as it is, for the split to report', () => {
    const entries = [
      { _id: 'a', x: { inherited: false, value: 1 }, y: null },
      'text',
      null,
      ['list'],
    ];

    expect(plainObjects(entries)).toEqual([
      { _id: 'a', x: 1 },
      'text',
      null,
      ['list'],
    ]);
  });
});

describe('withoutOperationalAttributes', () => {
  it('is a copy without what the tenant keeps for an object, and keeps every other member at every depth', () => {
    const object = {
      _id: 'zion',
      _rev: '3',
      _pushApiVersion: 1,
      createdBy: 'x',
      creationDate: 1,
      lastModifiedBy: 'y',
      lastModifiedDate: 2,
      nested: { _id: 'kept', _rev: 'kept' },
      kept: [1],
    };
    const before = JSON.stringify(object);

    const copy = withoutOperationalAttributes(object);

    expect(copy).toEqual({
      nested: { _id: 'kept', _rev: 'kept' },
      kept: [1],
    });
    expect(JSON.stringify(object)).toBe(before);
    expect(copy.nested).not.toBe(object.nested);
  });
});

describe('declaredAgentType: what the _type of a file declares', () => {
  it('is the _id of a _type that is an object', () => {
    expect(declaredAgentType({ _type: { _id: 'WebAgent' } })).toBe('WebAgent');
  });

  it('is nothing for a file without a _type and for a _type without an _id: the push fills the type of the folder', () => {
    expect(declaredAgentType({})).toBeUndefined();
    expect(declaredAgentType({ _type: {} })).toBeUndefined();
    expect(declaredAgentType({ _type: { name: 'Web' } })).toBeUndefined();
  });

  it.each([
    ['a text', 'WebAgent'],
    ['an empty text', ''],
    ['null', null],
    ['a number', 7],
    ['a list', [{ _id: 'WebAgent' }]],
    ['false', false],
  ])(
    'refuses a _type that is %s, which is no declaration of this type',
    (_, type) => {
      expect(() => declaredAgentType({ _type: type })).toThrow(
        'The _type of the file is not an object that names an agent type.'
      );
    }
  );

  it('reads an _id that is not a text as the text it is, which is no type of any owner', () => {
    expect(declaredAgentType({ _type: { _id: 5 } })).toBe('5');
  });
});

describe('the module stays pure', () => {
  it('imports nothing but the error class and the type of the overrides: no file system, no state, no output', () => {
    expect(importSpecifiersOf('src/ops/internal/AgentFileShape.ts')).toEqual([
      '../FrodoError',
      './FileSetEngine',
    ]);
  });
});
