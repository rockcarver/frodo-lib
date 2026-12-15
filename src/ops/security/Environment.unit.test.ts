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
} from './Environment';
import type { SecurityDeployment } from './SecurityTypes';

const NOT_CLOUD = 'Direct changes are made to a Cloud tenant only';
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
  it('is writable for a Cloud tenant', () => {
    expect(checkSecurityDeployment('cloud')).toEqual(OPEN);
  });

  it.each([
    ['forgeops', 'forgeops'],
    ['classic', 'classic'],
    ['nothing', undefined],
    ['an unknown deployment', 'cloud-ish'],
    ['the wrong case', 'Cloud'],
    ['a number', 1],
  ])('is refused for %s', (_name, deployment) => {
    expect(
      checkSecurityDeployment(deployment as SecurityDeployment | undefined)
    ).toEqual(refused(NOT_CLOUD));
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
    'refuses %s even when the information says that it is open, and does not look at it',
    (deployment) => {
      const info = {
        get immutable(): boolean {
          throw new Error('the information was read');
        },
        locked: false,
      };
      expect(checkSecurityEnvironment({ deployment, info })).toEqual(
        refused(NOT_CLOUD)
      );
      expect(
        checkSecurityEnvironment({
          deployment,
          info: { immutable: false, locked: false },
        })
      ).toEqual(refused(NOT_CLOUD));
    }
  );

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
