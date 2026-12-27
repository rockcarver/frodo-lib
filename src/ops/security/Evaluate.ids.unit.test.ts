/**
 * Run tests
 *
 *        npm run test:only Evaluate.ids
 *
 * The parts of the engine that make an id and a subject, which the scan and the
 * search for a finding by its id both use: the short id, the longer id of two
 * findings that collide, the filling of a template and the subject of a check.
 * Pure functions, no tenant. That the scan still makes the ids it made is
 * guarded by the golden and pin tests next to this one.
 */
import { jest } from '@jest/globals';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import {
  extendCollidingSecurityIds,
  fillSecurityTemplate,
  SECURITY_SHORT_ID_DIGITS,
  securityCheckSubject,
  securityFindingDigest,
  securityFindingIdMatches,
  securityFindingShortId,
} from './Evaluate';
import type { SecurityCheck } from './SecurityTypes';

const DIGEST = 'ABCDEF0123456789'.repeat(4);

describe('the short id of a finding', () => {
  it('is SEC-, the family, a hyphen and the first eight characters of the digest', () => {
    expect(SECURITY_SHORT_ID_DIGITS).toBe(8);
    expect(securityFindingShortId('JRN', DIGEST)).toBe('SEC-JRN-ABCDEF01');
  });

  it('is an id that the digest matches, in the short and the long form', () => {
    const id = securityFindingShortId('ATH', DIGEST);
    expect(securityFindingIdMatches(id, 'ATH', DIGEST)).toBe(true);
    expect(securityFindingIdMatches(id.slice(0, -1), 'ATH', DIGEST)).toBe(
      false
    );
  });
});

describe('the ids of the findings of a run, made longer where they collide', () => {
  /** A finding with a short id and a digest that starts with it. */
  const entry = (digest: string, id?: string) => ({
    id: id ?? securityFindingShortId('OA2', digest),
    digest: jest.fn(() => digest),
  });
  const first = `${'A'.repeat(8)}${'1'.repeat(56)}`;
  const second = `${'A'.repeat(8)}${'2'.repeat(56)}`;
  const third = `${'A'.repeat(8)}${'3'.repeat(56)}`;
  const other = `${'B'.repeat(8)}${'4'.repeat(56)}`;

  it('keeps every id when none collides, and asks for no digest', () => {
    const findings = [entry(first), entry(other)];
    expect(extendCollidingSecurityIds(findings)).toEqual([
      'SEC-OA2-AAAAAAAA',
      'SEC-OA2-BBBBBBBB',
    ]);
    for (const finding of findings)
      expect(finding.digest).not.toHaveBeenCalled();
  });

  it('gives two findings that share a short id its stem and twelve characters of their own digest', () => {
    const findings = [entry(first), entry(other), entry(second)];
    expect(extendCollidingSecurityIds(findings)).toEqual([
      `SEC-OA2-${'A'.repeat(8)}${'1'.repeat(4)}`,
      'SEC-OA2-BBBBBBBB',
      `SEC-OA2-${'A'.repeat(8)}${'2'.repeat(4)}`,
    ]);
    // only the findings that collide are asked for their digest
    expect(findings[0].digest).toHaveBeenCalledTimes(1);
    expect(findings[1].digest).not.toHaveBeenCalled();
    expect(findings[2].digest).toHaveBeenCalledTimes(1);
  });

  it('adds four characters at a time while another finding already has the id, looking at the findings before it as they were made longer', () => {
    // the first twelve characters of these two digests are alike
    const twin = `${'A'.repeat(8)}${'1'.repeat(4)}${'9'.repeat(52)}`;
    const ids = extendCollidingSecurityIds([
      entry(first),
      entry(twin),
      entry(third),
    ]);
    expect(ids[0]).toBe(`SEC-OA2-${'A'.repeat(8)}${'1'.repeat(4)}`);
    // the second finding finds its twelve characters taken by the first, whose id was made longer before
    expect(ids[1]).toBe(
      `SEC-OA2-${'A'.repeat(8)}${'1'.repeat(4)}${'9'.repeat(4)}`
    );
    expect(ids[2]).toBe(`SEC-OA2-${'A'.repeat(8)}${'3'.repeat(4)}`);
    expect(new Set(ids).size).toBe(3);
  });

  it('does not look at the findings after it, which still have their short id', () => {
    const twin = `${'A'.repeat(8)}${'1'.repeat(4)}${'9'.repeat(52)}`;
    // the twin comes first: its twelve characters are free when it looks, and the later finding takes sixteen
    const ids = extendCollidingSecurityIds([entry(twin), entry(first)]);
    expect(ids[0]).toBe(`SEC-OA2-${'A'.repeat(8)}${'1'.repeat(4)}`);
    expect(ids[1]).toBe(`SEC-OA2-${'A'.repeat(8)}${'1'.repeat(8)}`);
  });

  it('ends, and leaves one id to findings whose digests are alike all the way', () => {
    const findings = Array.from({ length: 20 }, () => entry(first));
    const ids = extendCollidingSecurityIds(findings);
    expect(ids).toHaveLength(20);
    // the first fourteen get twelve, sixteen ... sixty four characters; the others have no longer id to have
    expect(ids[0]).toBe(`SEC-OA2-${first.slice(0, 12)}`);
    expect(ids[13]).toBe(`SEC-OA2-${first}`);
    expect(ids[19]).toBe(`SEC-OA2-${first}`);
  });

  it('does not change what it is given, and returns a list of the same length', () => {
    const findings = [entry(first), entry(second)];
    const before = findings.map(({ id }) => id);
    const ids = extendCollidingSecurityIds(findings);
    expect(findings.map(({ id }) => id)).toEqual(before);
    expect(ids).toHaveLength(2);
    expect(extendCollidingSecurityIds([])).toEqual([]);
  });

  it('makes the same ids as a scan that has two findings that collide', async () => {
    // the function of the digest and of the id, as the scan calls them
    const [one, two] = ['subject-one', 'subject-two'].map((subjectId) =>
      securityFindingDigest({
        component: 'am',
        check: 'xx.check',
        realm: '/alpha',
        subjectType: 'type',
        subjectId,
      })
    );
    const ids = extendCollidingSecurityIds([
      { id: 'SEC-XCK-SAME0000', digest: () => one },
      { id: 'SEC-XCK-SAME0000', digest: () => two },
    ]);
    expect(ids).toEqual([
      `SEC-XCK-${one.slice(0, 12)}`,
      `SEC-XCK-${two.slice(0, 12)}`,
    ]);
  });
});

describe('the filling of a template and the subject of a check', () => {
  const policy = { session: { maxIdleMinutes: 15 }, name: 'strict' };
  const fill = (over: Record<string, unknown> = {}) =>
    fillSecurityTemplate({
      template: '{realm}|{element._id}|{policy.session.maxIdleMinutes}',
      element: { _id: 'bravo' },
      realm: '/alpha',
      policy,
      component: 'am',
      ...over,
    });

  it('fills the realm, the id of the element and a value of the policy', () => {
    expect(fill()).toBe('/alpha|bravo|15');
  });

  it('leaves {realm} as it is for a component that has no realm', () => {
    expect(fill({ component: 'idm' })).toBe('{realm}|bravo|15');
    expect(fill({ component: undefined })).toBe('{realm}|bravo|15');
  });

  it('cuts and masks the id of the element only when it is asked to', () => {
    const long = 'x'.repeat(5000);
    expect(
      fillSecurityTemplate({
        template: '{element._id}',
        element: { _id: long },
        policy,
      })
    ).toBe(long);
    expect(
      fillSecurityTemplate({
        template: '{element._id}',
        element: { _id: long },
        policy,
        bounded: true,
      }).length
    ).toBeLessThan(long.length);
  });

  it('names an element that is not there as the text undefined, as the scan does', () => {
    expect(fill({ element: undefined })).toBe('/alpha|undefined|15');
  });

  it('puts the text of a placeholder that it does not know into the result as it is', () => {
    expect(
      fillSecurityTemplate({
        template: '{element.name}{realm',
        element: { _id: 'x' },
        policy,
        component: 'am',
      })
    ).toBe('{element.name}{realm');
  });

  it('makes the subject of a check: its type and its whole id', () => {
    const check = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (item) => item.id === 'oauth2.client.implicit-grant'
    ) as SecurityCheck;
    const id = 'c'.repeat(5000);
    expect(
      securityCheckSubject({
        check,
        element: { _id: id },
        realm: '/alpha',
        policy,
      })
    ).toEqual({ type: 'oauth2-client', id });
    const settings = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (item) => item.id === 'session.max-time-long'
    ) as SecurityCheck;
    expect(
      securityCheckSubject({ check: settings, realm: '/alpha', policy })
    ).toEqual({ type: 'session-service', id: '/alpha:max' });
  });

  it('takes the component of a check from its source', () => {
    const check = {
      ...(BUILTIN_SECURITY_CATALOGUE.checks[0] as SecurityCheck),
      read: 'idm-access',
      subject: { type: 'rule', id: '{realm}/{element._id}' },
    } as SecurityCheck;
    expect(
      securityCheckSubject({
        check,
        element: { _id: 'r1' },
        realm: '/alpha',
        policy,
      })
    ).toEqual({ type: 'rule', id: '{realm}/r1' });
  });
});
