/**
 * Run tests
 *
 *        npm run test:only Evaluate.subjects
 *
 * What an evaluation says was read about the subject of each finding, when it is asked for: digests only, of what each
 * check looks at, and nothing else of the result depends on it. A unit test over made-up data.
 */
import {
  journey,
  JOURNEY_CHECKS,
  ref,
  snapshot,
  SUCCESS,
} from '../../test/utils/SecurityJourneyKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { runSecurityChecks, type RunSecurityChecksOptions } from './Evaluate';
import { analyzeSessionGates } from './Journeys/Analysis';
import type { SecurityCheck, SecuritySubjectData } from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const HEX = /^[0-9a-f]{16}$/;

const bundled = (id: string): SecurityCheck =>
  BUILTIN_SECURITY_CATALOGUE.checks.find((check) => check.id === id);

async function evaluate(
  checks: SecurityCheck[],
  data: unknown,
  options: Partial<RunSecurityChecksOptions> = {}
) {
  const result = await runSecurityChecks({
    checks,
    policy,
    realm: 'alpha',
    readSource: () => data,
    subjects: true,
    ...options,
  });
  expect(result.unreadable).toEqual([]);
  return result;
}

/** What was read about the subject of a finding of a result. */
const about = (
  result: RunSecurityChecksResult,
  finding: SecurityFinding
): SecuritySubjectData =>
  result.subjects.find(
    (entry) =>
      entry.check === finding.check && entry.subject.id === finding.subject.id
  );

/** What was read about the one finding of one check on the data. */
async function readOf(
  check: SecurityCheck | string,
  data: unknown
): Promise<Record<string, string>> {
  const result = await evaluate(
    [typeof check === 'string' ? bundled(check) : check],
    data
  );
  expect(result.findings).toHaveLength(1);
  return about(result, result.findings[0]).read;
}

const client = (redirects: unknown, extra: Record<string, unknown> = {}) => [
  {
    _id: 'sample-client',
    _rev: '1',
    coreOAuth2ClientConfig: {
      redirectionUris: redirects,
      clientSecret: 'planted-secret-value',
    },
    ...extra,
  },
];

const HTTP = 'http://openam-matrix.example.com/a';

describe('what was read about the subject of a finding', () => {
  it('is left out of the result unless it is asked for', async () => {
    const data = client([HTTP]);
    const asked = await evaluate(
      [bundled('oauth2.client.insecure-redirect')],
      data
    );
    const { subjects, ...rest } = asked;
    const plain = await runSecurityChecks({
      checks: [bundled('oauth2.client.insecure-redirect')],
      policy,
      realm: 'alpha',
      readSource: () => data,
    });
    expect(plain).not.toHaveProperty('subjects');
    expect(rest).toEqual(plain);
    expect(subjects).toHaveLength(1);
  });

  it('is a digest of each path of an element that the check names, and nothing of the values', async () => {
    const read = await readOf(
      'oauth2.client.insecure-redirect',
      client([HTTP])
    );
    expect(Object.keys(read)).toEqual([
      'coreOAuth2ClientConfig.redirectionUris',
    ]);
    expect(read['coreOAuth2ClientConfig.redirectionUris']).toMatch(HEX);
    expect(JSON.stringify(read)).not.toContain('matrix');
  });

  it('changes with a value that the check reads, and not with another member or the order of the values', async () => {
    const other = 'http://openam-matrix.example.com/b';
    const check = 'oauth2.client.insecure-redirect';
    const before = await readOf(check, client([HTTP, other]));
    expect(await readOf(check, client([other, HTTP]))).toEqual(before);
    expect(
      await readOf(check, client([HTTP, other], { _rev: '2', note: 'x' }))
    ).toEqual(before);
    expect(await readOf(check, client([HTTP]))).not.toEqual(before);
  });

  it('holds the paths of what a check evaluates beside those of its evidence', async () => {
    expect(
      Object.keys(
        await readOf('oauth2.client.idtoken-not-encrypted', [
          {
            _id: 'sample-client',
            coreOAuth2ClientConfig: { scopes: ['openid'] },
          },
        ])
      )
    ).toEqual([
      'coreOAuth2ClientConfig.scopes',
      'signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
    ]);
    expect(
      Object.keys(
        await readOf('authn.lockout-disabled', {
          accountlockout: { loginFailureLockoutMode: false },
        })
      )
    ).toEqual([
      'accountlockout.lockoutDuration',
      'accountlockout.loginFailureCount',
      'accountlockout.loginFailureDuration',
      'accountlockout.loginFailureLockoutMode',
      'accountlockout.storeInvalidAttemptsInDataStore',
    ]);
  });

  it('tells a value that appears from none, and takes null for none', async () => {
    const lockout = (count?: unknown) => ({
      accountlockout: {
        loginFailureLockoutMode: false,
        ...(count === undefined ? {} : { loginFailureCount: count }),
      },
    });
    const absent = await readOf('authn.lockout-disabled', lockout());
    expect(await readOf('authn.lockout-disabled', lockout(null))).toEqual(
      absent
    );
    expect(await readOf('authn.lockout-disabled', lockout(3))).not.toEqual(
      absent
    );
  });

  it('is a digest of the whole list of a check that looks through a list', async () => {
    const read = await readOf('password.no-dictionary', {
      validator: [{ type: 'length-based', enabled: true }],
    });
    expect(Object.keys(read)).toEqual(['validator']);
    const more = await readOf('password.no-dictionary', {
      validator: [
        { type: 'length-based', enabled: true },
        { type: 'repeated-characters', enabled: true },
      ],
    });
    expect(more.validator).not.toBe(read.validator);
  });

  it('holds no secret of the data: two sources that differ only in one give one digest', async () => {
    const data = (secret: string) => ({
      validator: [
        { type: 'length-based', enabled: true, sharedSecret: secret },
      ],
    });
    const one = await readOf('password.no-dictionary', data('planted-one'));
    expect(await readOf('password.no-dictionary', data('planted-two'))).toEqual(
      one
    );
  });

  it('is that of the list and of the element that a check selects from it', async () => {
    const select: SecurityCheck = {
      ...bundled('oauth2.client.password-grant'),
      evaluate: {
        type: 'select',
        from: 'entries',
        where: { path: 'name', op: 'eq', value: 'a' },
        then: { path: 'advancedOAuth2ClientConfig.grantTypes', op: 'present' },
      },
    };
    const data = (other: string) => ({
      entries: [
        { name: 'a', advancedOAuth2ClientConfig: { grantTypes: ['x'] } },
        { name: other },
      ],
    });
    const before = await readOf(select, data('b'));
    expect(Object.keys(before)).toEqual([
      'advancedOAuth2ClientConfig.grantTypes',
      'entries',
    ]);
    const after = await readOf(select, data('c'));
    expect(after.entries).not.toBe(before.entries);
    expect(after['advancedOAuth2ClientConfig.grantTypes']).toBe(
      before['advancedOAuth2ClientConfig.grantTypes']
    );
  });

  it('is of a journey what its record says: the wires, what they are called and the digests', async () => {
    const [record] = analyzeSessionGates(
      snapshot([
        journey('j', 'u', {
          u: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        }),
      ]),
      { ways: true }
    );
    record.read = { 'journey:j': '0123456789abcdef' };
    const result = await evaluate(JOURNEY_CHECKS, [record]);
    expect(result.findings).toHaveLength(1);
    const said = about(result, result.findings[0]);
    expect(said).toEqual({
      component: 'am',
      check: result.findings[0].check,
      realm: 'alpha',
      subject: result.findings[0].subject,
      wires: record.wires,
      labels: record.labels,
      read: record.read,
    });
    // nothing of the record is in the finding but its evidence
    expect(JSON.stringify(result.findings)).not.toContain(record.wires[0]);
  });

  it('takes nothing but digests from a record that a caller made, and masks what a wire is called', async () => {
    const [record] = analyzeSessionGates(
      snapshot([
        journey('j', 'u', {
          u: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        }),
      ])
    );
    const saidOf = async (
      members: Record<string, unknown>
    ): Promise<Partial<SecuritySubjectData>> => {
      const result = await evaluate(JOURNEY_CHECKS, [
        { ...record, ...members },
      ]);
      // without the members that name the subject
      const { component, check, realm, subject, ...said } = about(
        result,
        result.findings[0]
      );
      return said;
    };
    expect(await saidOf({})).toEqual({});
    expect(
      await saidOf({
        wires: ['0123456789abcdef', 'planted-secret-value'],
        read: { 'node:a': 'planted-secret-value' },
      })
    ).toEqual({});
    let called = 0;
    const getter = Object.defineProperty({}, 'node:a', {
      enumerable: true,
      get: () => ++called,
    });
    expect(await saidOf({ read: getter })).toEqual({});
    expect(called).toBe(0);
    expect(
      await saidOf({
        wires: ['0123456789abcdef'],
        labels: {
          '0123456789abcdef':
            'https://alice:planted-secret-value@openam-matrix.example.com/am',
        },
      })
    ).toEqual({
      wires: ['0123456789abcdef'],
      labels: { '0123456789abcdef': expect.any(String) },
    });
    expect(
      JSON.stringify(
        await saidOf({
          wires: ['0123456789abcdef'],
          labels: {
            '0123456789abcdef':
              'https://alice:planted-secret-value@openam-matrix.example.com/am',
          },
        })
      )
    ).not.toContain('planted-secret-value');
  });

  it('is dropped with the findings of a check that fails', async () => {
    const data = [
      ...client([HTTP]),
      {
        _id: 'broken-client',
        coreOAuth2ClientConfig: {
          get redirectionUris(): string[] {
            throw new Error('boom');
          },
        },
      },
    ];
    const result = await runSecurityChecks({
      checks: [bundled('oauth2.client.insecure-redirect')],
      policy,
      readSource: () => data,
      subjects: true,
    });
    expect(result.findings).toEqual([]);
    expect(result.unreadable).toHaveLength(1);
    expect(result.subjects).toEqual([]);
  });

  describe('of a subject that a check reported once', () => {
    const redirect = bundled('oauth2.client.insecure-redirect');
    const gone = (check: SecurityCheck, type: string, id: string) => ({
      check: check.id,
      subject: { type, id },
    });
    const safe = client(['https://openam-matrix.example.com/am']);

    it('is said when the subject is there and not reported, and not when it is not there', async () => {
      const asked = gone(redirect, redirect.subject.type, 'sample-client');
      const result = await evaluate([redirect], safe, { gone: [asked] });
      expect(result.findings).toEqual([]);
      expect(result.subjects).toEqual([
        {
          component: 'am',
          check: redirect.id,
          realm: 'alpha',
          subject: asked.subject,
          read: {
            'coreOAuth2ClientConfig.redirectionUris':
              expect.stringMatching(HEX),
          },
        },
      ]);
      for (const other of [
        gone(redirect, redirect.subject.type, 'another-client'),
        gone(redirect, 'another-type', 'sample-client'),
        gone(bundled('oauth2.client.password-grant'), 'x', 'sample-client'),
      ])
        expect(
          (await evaluate([redirect], safe, { gone: [other] })).subjects
        ).toEqual([]);
    });

    it('is not said unless it is asked about', async () => {
      expect((await evaluate([redirect], safe)).subjects).toEqual([]);
    });

    const lockout = (mode: boolean) => ({
      accountlockout: { loginFailureLockoutMode: mode },
    });

    it.each([
      ['authn.lockout-disabled', lockout(false), lockout(true)],
      [
        'password.no-dictionary',
        { validator: [] },
        { validator: [{ type: 'dictionary', enabled: true }] },
      ],
    ])(
      'is said of the source for a check that is about it: %s',
      async (id, reported, data) => {
        const check = bundled(id);
        const { findings } = await evaluate([check], reported);
        expect(findings).toHaveLength(1);
        const result = await evaluate([check], data, {
          gone: [
            {
              check: id,
              subject: {
                type: findings[0].subject.type,
                id: findings[0].subject.id,
              },
            },
          ],
        });
        expect(result.findings).toEqual([]);
        expect(result.subjects).toHaveLength(1);
        expect(Object.keys(result.subjects[0].read).length).toBeGreaterThan(0);
      }
    );

    it('is said of the list and the selected element for a check that selects one', async () => {
      const select: SecurityCheck = {
        ...bundled('oauth2.client.password-grant'),
        evaluate: {
          type: 'select',
          from: 'entries',
          where: { path: 'name', op: 'eq', value: 'a' },
          then: { path: 'advancedOAuth2ClientConfig', op: 'present' },
        },
      };
      const { findings } = await evaluate([select], {
        entries: [{ name: 'a', advancedOAuth2ClientConfig: {} }],
      });
      const result = await evaluate(
        [select],
        { entries: [] },
        {
          gone: [{ check: select.id, subject: findings[0].subject }],
        }
      );
      expect(Object.keys(result.subjects[0].read)).toEqual([
        'advancedOAuth2ClientConfig',
        'advancedOAuth2ClientConfig.grantTypes',
        'entries',
      ]);
    });
  });
});
