/**
 * Run tests
 *
 *        npm run test:only Components.unit
 *
 * The registry of components: which sources have one, and which words are one.
 * Pure functions, no tenant and no recording.
 */
import {
  isSecurityComponent,
  securityComponentLabel,
  securityComponentOfSource,
} from './Components';
import { SECURITY_SUPPORTED } from './Evaluate';

/** Names that an object lookup would find on any object. */
const OBJECT_NAMES = [
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'toLocaleString',
  'propertyIsEnumerable',
];

/** The component of every source that the engine supports: the one table that a source has to be added to. */
const COMPONENT_OF = {
  'authn-settings': 'am',
  'session-service': 'am',
  'oauth2-provider': 'am',
  'oauth2-clients': 'am',
  'password-policy': 'am',
  journeys: 'am',
  'idm-access': 'idm',
  'env-certificates': 'cloud',
  'oauth2-jwks': 'am',
  'saml-entities': 'am',
  'secret-mappings': 'am',
  'secret-mapping-targets': 'am',
} as const;

describe('the component of a source', () => {
  it.each(SECURITY_SUPPORTED.sources)(
    'is the component in the table for the source %s, which the engine supports',
    (source) => {
      expect(securityComponentOfSource(source)).toBe(COMPONENT_OF[source]);
    }
  );

  it('is idm for the Identity Management access source, cloud for the certificates, and am for every other source', () => {
    expect(securityComponentOfSource('idm-access')).toBe('idm');
    expect(
      SECURITY_SUPPORTED.sources.filter(
        (source) => securityComponentOfSource(source) !== 'am'
      )
    ).toEqual(['idm-access', 'env-certificates']);
  });

  it('has a row for every source that the engine supports and for none that it does not', () => {
    const known = SECURITY_SUPPORTED.sources.filter(
      (source) => securityComponentOfSource(source) !== undefined
    );
    expect(known).toEqual(SECURITY_SUPPORTED.sources);
    expect(Object.keys(COMPONENT_OF).sort()).toEqual(
      [...SECURITY_SUPPORTED.sources].sort()
    );
    for (const name of ['unknown', '', ' authn-settings', 'idm', 'IDM-ACCESS'])
      expect(securityComponentOfSource(name)).toBeUndefined();
  });

  it.each([...OBJECT_NAMES, 5, null, undefined, true, {}, [], Symbol('x')])(
    'is nothing for %p, which is not a source',
    (value) => {
      expect(securityComponentOfSource(value)).toBeUndefined();
    }
  );
});

describe('the words that are a component', () => {
  it.each([
    ['am', 'AM'],
    ['idm', 'IDM'],
    ['cloud', 'Cloud Environment'],
  ])('knows %s, with its label %s', (word, label) => {
    expect(isSecurityComponent(word)).toBe(true);
    expect(securityComponentLabel(word as 'am')).toBe(label);
  });

  it.each([
    ...OBJECT_NAMES,
    '',
    'AM',
    'Idm',
    ' am',
    'am ',
    'cloud-environment',
    5,
    null,
    undefined,
    ['am'],
    { am: true },
  ])('does not know %j', (value) => {
    expect(isSecurityComponent(value)).toBe(false);
  });

  it('does not find a word through the prototype of an object', () => {
    Object.defineProperty(Object.prototype, 'am', {
      value: 'polluted',
      configurable: true,
    });
    try {
      expect(isSecurityComponent('constructor')).toBe(false);
      expect(securityComponentOfSource('am')).toBeUndefined();
    } finally {
      delete (Object.prototype as unknown as Record<string, unknown>).am;
    }
  });
});
