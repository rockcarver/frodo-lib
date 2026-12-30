/**
 * Run tests
 *
 *        npm run test:only Environment.unit
 *
 * Whether the environment takes a direct change: a pure reading of the
 * environment information and the deployment. No request is made here.
 */
import {
  checkSecurityDeployment,
  checkSecurityEnvInfo,
  checkSecurityEnvironment,
  checkSecurityUnreportedEnvInfo,
  SECURITY_UNREPORTED_WRITABILITY_SENTENCE,
  securityDeploymentIsUnreported,
} from './Environment';
import type { SecurityDeployment } from './SecurityTypes';

const NOT_SUPPORTED =
  'The library makes direct changes to a Cloud, ForgeOps or Classic deployment only';
const CLOUD_ANSWER =
  'The deployment answers as a Cloud tenant but is connected as another type: connect again';
const NO_ANSWER =
  'The environment did not say whether it accepts direct changes';
const NO_IMMUTABLE = 'The environment did not say whether it is immutable';
const IMMUTABLE =
  'The environment is immutable and does not accept direct changes: make the change in a development environment and promote it';
const NO_LOCKED = 'The environment did not say whether it is locked';
const LOCKED = 'The environment is locked and does not accept direct changes';
const refused = (reason: string) => ({ writable: false, reason });
const OPEN = { writable: true };

describe('the deployment', () => {
  it.each(['cloud', 'forgeops', 'classic'] as const)(
    'is one that the library changes: %s',
    (deployment) => {
      expect(checkSecurityDeployment(deployment)).toEqual(OPEN);
    }
  );

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an unknown deployment', 'cloud-ish'],
    ['the wrong case', 'Cloud'],
    ['the wrong case of another type', 'ForgeOps'],
    ['a text with a blank', 'classic '],
    ['a number', 1],
    ['a list that holds a type', ['cloud']],
    ['an object that reads as a type', { toString: () => 'cloud' }],
    ['a name of Object.prototype', '__proto__'],
  ])('is refused for %s', (_name, deployment) => {
    expect(
      checkSecurityDeployment(deployment as SecurityDeployment | undefined)
    ).toEqual(refused(NOT_SUPPORTED));
  });

  it('says of a ForgeOps or Classic deployment, and of nothing else, that it cannot say whether it takes a change', () => {
    expect(securityDeploymentIsUnreported('forgeops')).toBe(true);
    expect(securityDeploymentIsUnreported('classic')).toBe(true);
    for (const deployment of ['cloud', 'Classic', 'other', undefined])
      expect(
        securityDeploymentIsUnreported(deployment as SecurityDeployment)
      ).toBe(false);
  });

  it('words what such a deployment cannot say without a claim about what it does', () => {
    expect(SECURITY_UNREPORTED_WRITABILITY_SENTENCE).toBe(
      'This deployment does not report whether it accepts direct changes. The change can be lost if its configuration is deployed again from another source.'
    );
  });
});

describe('the answer of a ForgeOps or Classic deployment', () => {
  it.each([
    ['nothing (the request failed or was refused)', undefined],
    ['null', null],
    ['a page of a web server', '<html>login</html>'],
    ['a number', 404],
    ['a list', []],
    ['an object of its own', { code: 404, message: 'Not found' }],
    ['an empty object', {}],
    [
      'members that are only inherited',
      Object.create({ immutable: true, locked: true }),
    ],
    ['a member of another case', { Immutable: true }],
  ])('does not stand against a change: %s', (_name, info) => {
    expect(checkSecurityUnreportedEnvInfo(info)).toEqual(OPEN);
  });

  it.each([
    ['an open Cloud tenant', { immutable: false, locked: false }],
    ['an immutable Cloud tenant', { immutable: true, locked: false }],
    ['immutable alone', { immutable: false }],
    ['locked alone', { locked: true }],
    ['immutable as a text', { immutable: 'false' }],
    ['immutable as undefined', { immutable: undefined }],
  ])('stands against it when it answers as %s', (_name, info) => {
    expect(checkSecurityUnreportedEnvInfo(info)).toEqual(refused(CLOUD_ANSWER));
  });

  it('asks only whether the answer has the members, and calls no getter of it', () => {
    let read = 0;
    const info = {
      get immutable(): boolean {
        read++;
        throw new Error('placeholder-getter-0009');
      },
    };
    expect(checkSecurityUnreportedEnvInfo(info)).toEqual(refused(CLOUD_ANSWER));
    expect(read).toBe(0);
  });

  it('is refused when it cannot be asked about its members, and says so without its text', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const trapped = new Proxy(
      {},
      {
        getOwnPropertyDescriptor: () => {
          throw new Error('placeholder-trap-0010');
        },
      }
    );
    for (const info of [revoked.proxy, trapped])
      expect(checkSecurityUnreportedEnvInfo(info)).toEqual(refused(NO_ANSWER));
  });

  it('is not moved by a polluted Object.prototype', () => {
    Object.defineProperty(Object.prototype, 'immutable', {
      value: true,
      configurable: true,
    });
    try {
      expect(checkSecurityUnreportedEnvInfo({})).toEqual(OPEN);
    } finally {
      delete (Object.prototype as Record<string, unknown>).immutable;
    }
  });
});

describe('the answer of the environment information', () => {
  it('takes a change only when immutable and locked are both exactly false', () => {
    expect(checkSecurityEnvInfo({ immutable: false, locked: false })).toEqual(
      OPEN
    );
  });

  it('counts a member that the answer has itself and not one that it inherits', () => {
    const inherited = Object.create({ immutable: false, locked: false });
    expect(checkSecurityEnvInfo(inherited)).toEqual(refused(NO_IMMUTABLE));
    expect(
      checkSecurityEnvInfo(
        Object.assign(Object.create({ locked: false }), { immutable: false })
      )
    ).toEqual(refused(NO_LOCKED));
    expect(
      checkSecurityEnvInfo(
        Object.assign(Object.create({ immutable: false }), { locked: false })
      )
    ).toEqual(refused(NO_IMMUTABLE));
    expect(
      checkSecurityEnvInfo(
        Object.assign(Object.create({ immutable: true }), {
          immutable: false,
          locked: false,
        })
      )
    ).toEqual(OPEN);
  });

  it('reads nothing else of the answer', () => {
    expect(
      checkSecurityEnvInfo({
        immutable: false,
        locked: false,
        region: 'eu',
        tier: 'dev',
        message_box_html: '<b>hello</b>',
      })
    ).toEqual(OPEN);
  });

  it.each([
    ['nothing (the request failed or was refused)', undefined],
    ['null', null],
    ['a text', 'immutable'],
    ['a number', 0],
    ['a list', [{ immutable: false, locked: false }]],
    ['a boolean', false],
  ])('refuses %s', (_name, info) => {
    expect(checkSecurityEnvInfo(info)).toEqual(refused(NO_ANSWER));
  });

  it.each([
    ['immutable is missing', { locked: false }],
    ['immutable is the text "false"', { immutable: 'false', locked: false }],
    ['immutable is 0', { immutable: 0, locked: false }],
    ['immutable is null', { immutable: null, locked: false }],
    ['immutable is undefined', { immutable: undefined, locked: false }],
    ['immutable is an object', { immutable: {}, locked: false }],
    ['both are missing', {}],
  ])('refuses an answer where %s', (_name, info) => {
    expect(checkSecurityEnvInfo(info)).toEqual(refused(NO_IMMUTABLE));
  });

  it.each([
    ['locked is missing', { immutable: false }],
    ['locked is the text "false"', { immutable: false, locked: 'false' }],
    ['locked is 0', { immutable: false, locked: 0 }],
    ['locked is null', { immutable: false, locked: null }],
    ['locked is undefined', { immutable: false, locked: undefined }],
  ])('refuses an answer where %s', (_name, info) => {
    expect(checkSecurityEnvInfo(info)).toEqual(refused(NO_LOCKED));
  });

  it('refuses an environment that is immutable, whatever locked says', () => {
    expect(checkSecurityEnvInfo({ immutable: true, locked: false })).toEqual(
      refused(IMMUTABLE)
    );
    expect(checkSecurityEnvInfo({ immutable: true, locked: true })).toEqual(
      refused(IMMUTABLE)
    );
    expect(checkSecurityEnvInfo({ immutable: true })).toEqual(
      refused(IMMUTABLE)
    );
  });

  it('refuses an environment that is locked', () => {
    expect(checkSecurityEnvInfo({ immutable: false, locked: true })).toEqual(
      refused(LOCKED)
    );
  });

  it('holds a text that names no value of the answer', () => {
    const answer = checkSecurityEnvInfo({
      immutable: 'placeholder-immutable-0008',
      locked: false,
    });
    expect(JSON.stringify(answer)).not.toContain('placeholder');
  });
});

describe('the deployment and the answer together', () => {
  it('takes a change for a Cloud tenant that is neither immutable nor locked', () => {
    expect(
      checkSecurityEnvironment({
        deployment: 'cloud',
        info: { immutable: false, locked: false },
      })
    ).toEqual(OPEN);
  });

  it.each(['forgeops', 'classic'] as const)(
    'refuses %s when the information is the one of a Cloud tenant, even an open one, and takes it when there is none',
    (deployment) => {
      expect(
        checkSecurityEnvironment({
          deployment,
          info: { immutable: false, locked: false },
        })
      ).toEqual(refused(CLOUD_ANSWER));
      expect(checkSecurityEnvironment({ deployment, info: undefined })).toEqual(
        OPEN
      );
    }
  );

  it('refuses another type of deployment without looking at the information', () => {
    const info = {
      get immutable(): boolean {
        throw new Error('the information was read');
      },
    };
    expect(
      checkSecurityEnvironment({
        deployment: 'other' as SecurityDeployment,
        info,
      })
    ).toEqual(refused(NOT_SUPPORTED));
  });

  it('refuses a Cloud tenant on every answer that is not exactly open', () => {
    for (const info of [
      undefined,
      {},
      { immutable: true, locked: false },
      { immutable: false, locked: true },
      { immutable: false },
    ])
      expect(
        checkSecurityEnvironment({ deployment: 'cloud', info })
      ).toMatchObject({ writable: false });
  });
});
