import { FrodoError } from '../../FrodoError';
import { securityFailureStatus, securityReadFailure } from './Cause';

const BASE = 'Error reading security session service';

/** What a failed request of the api layer looks like: the answer, the request and the credential are on it. */
const answer = (status: number, extra: object = {}): Error =>
  Object.assign(new Error('Request failed with status code'), {
    response: { status, data: { message: 'SECRET-BODY' } },
    config: {
      url: 'https://private-host.example/am/json/realms/root',
      headers: { Authorization: 'Bearer SECRET-TOKEN' },
    },
    ...extra,
  });

const messageOf = (cause: unknown): string =>
  securityReadFailure(BASE, cause).message;

describe('the failure of a security read', () => {
  it('names the read, keeps the cause and adds nothing when the cause says nothing', () => {
    const cause = new Error('socket closed');
    const failure = securityReadFailure(BASE, cause);
    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure.message).toBe(BASE);
    expect(failure.originalErrors).toEqual([cause]);
    for (const nothing of [null, undefined, 'forbidden', 7, {}, []])
      expect(messageOf(nothing)).toBe(BASE);
  });

  it('adds the HTTP status of the answer that failed', () => {
    expect(messageOf(answer(404))).toBe(`${BASE} (HTTP 404)`);
    expect(messageOf(answer(500))).toBe(`${BASE} (HTTP 500)`);
    expect(messageOf(Object.assign(new Error('x'), { httpStatus: 403 }))).toBe(
      `${BASE} (HTTP 403)`
    );
  });

  it('finds the status and the code under layers of FrodoError', () => {
    expect(
      messageOf(new FrodoError('outer', new FrodoError('inner', answer(404))))
    ).toBe(`${BASE} (HTTP 404)`);
    const refusal = Object.assign(new FrodoError('wrapped', answer(403)), {
      code: 'OPERATION_NOT_AVAILABLE',
    });
    expect(messageOf(refusal)).toBe(
      `${BASE} (HTTP 403, OPERATION_NOT_AVAILABLE)`
    );
    // a code that a wrapper does not copy is found below it
    expect(messageOf(new FrodoError('outer', refusal))).toBe(
      `${BASE} (HTTP 403, OPERATION_NOT_AVAILABLE)`
    );
  });

  it('takes the first status of a failure that wraps several', () => {
    expect(
      messageOf(new FrodoError('wrapped', [answer(500), answer(403)]))
    ).toBe(`${BASE} (HTTP 500)`);
  });

  it('adds the code of a failure that has no answer, when it is a code and not a sentence', () => {
    expect(
      messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))
    ).toBe(`${BASE} (ECONNREFUSED)`);
    // a transport code next to a status is noise: the status is what matters
    expect(messageOf(answer(500, { code: 'ERR_BAD_RESPONSE' }))).toBe(
      `${BASE} (HTTP 500)`
    );
    for (const code of [
      'connect to https://private-host.example failed',
      'lowercase',
      'X',
      `A${'B'.repeat(80)}`,
      '',
      7,
      null,
      { toString: () => 'ECONNREFUSED' },
    ])
      expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(BASE);
  });

  it.each([
    ['below 100', 99],
    ['above 599', 600],
    ['a fraction', 404.5],
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['a text', '404'],
    ['an object', { valueOf: () => 404 }],
    ['negative', -404],
  ])('ignores a status that is %s', (_name, status) => {
    expect(
      messageOf(Object.assign(new Error('x'), { httpStatus: status }))
    ).toBe(BASE);
    expect(messageOf(answer(status as number))).toBe(BASE);
  });

  it('never carries a body, a URL, a host or a token', () => {
    const text = messageOf(
      answer(500, {
        message: 'https://private-host.example Bearer SECRET-TOKEN',
        code: 'ERR_BAD_RESPONSE',
      })
    );
    expect(text).toBe(`${BASE} (HTTP 500)`);
    expect(text).not.toMatch(/SECRET|private-host|Bearer|https?:/);
  });

  describe('against an error that is hostile', () => {
    it('reads own properties only', () => {
      const inherited = Object.create({
        httpStatus: 404,
        response: { status: 404 },
        code: 'OPERATION_NOT_AVAILABLE',
      });
      expect(messageOf(inherited)).toBe(BASE);
      const viaPrototype = Object.assign(new Error('x'), {
        originalErrors: Object.create({ 0: answer(404), length: 1 }),
      });
      expect(messageOf(viaPrototype)).toBe(BASE);
      const parsed = JSON.parse('{"__proto__":{"httpStatus":404}}');
      expect(messageOf(parsed)).toBe(BASE);
      expect(({} as { httpStatus?: number }).httpStatus).toBeUndefined();
    });

    it('does not throw for a revoked Proxy, a throwing getter or a throwing length', () => {
      const revoked = Proxy.revocable({}, {});
      revoked.revoke();
      expect(messageOf(revoked.proxy)).toBe(BASE);
      expect(
        messageOf(
          Object.assign(new Error('x'), { originalErrors: [revoked.proxy] })
        )
      ).toBe(BASE);
      const failure = securityReadFailure(BASE, revoked.proxy);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(BASE);
      const getter = Object.defineProperty(new Error('x'), 'httpStatus', {
        enumerable: true,
        get() {
          throw new Error('boom');
        },
      });
      expect(messageOf(getter)).toBe(BASE);
      const response = Object.defineProperty(new Error('x'), 'response', {
        enumerable: true,
        get() {
          throw new Error('boom');
        },
      });
      expect(messageOf(response)).toBe(BASE);
      const hostileList = Object.assign(new Error('x'), {
        originalErrors: new Proxy([], {
          get() {
            throw new Error('boom');
          },
        }),
      });
      expect(messageOf(hostileList)).toBe(BASE);
    });

    it('stops at a loop, at a deep chain and at a list that is a text, a sparse array or too long', () => {
      const loop = new Error('loop') as Error & { originalErrors: unknown[] };
      loop.originalErrors = [loop];
      expect(messageOf(loop)).toBe(BASE);
      let deep: Error = answer(404);
      for (let level = 0; level < 40; level++)
        deep = new FrodoError(`level ${level}`, deep);
      // the search stops long before the status, and says nothing instead of looking for ever
      expect(messageOf(deep)).toBe(BASE);
      // the status of the 6th layer below the failure is found, the one of the 7th is not
      const chain = (layers: number): Error => {
        let failure: Error = answer(404);
        for (let layer = 0; layer < layers; layer++)
          failure = Object.assign(new Error('layer'), {
            originalErrors: [failure],
          });
        return failure;
      };
      expect(messageOf(chain(6))).toBe(`${BASE} (HTTP 404)`);
      expect(messageOf(chain(7))).toBe(BASE);
      expect(
        messageOf(Object.assign(new Error('x'), { originalErrors: 'text' }))
      ).toBe(BASE);
      const sparse = Object.assign(new Error('x'), {
        originalErrors: new Array(5),
      });
      expect(messageOf(sparse)).toBe(BASE);
      const wide = Object.assign(new Error('x'), {
        originalErrors: [
          ...Array.from({ length: 5000 }, () => ({})),
          answer(404),
        ],
      });
      expect(messageOf(wide)).toBe(BASE);
    });
  });
});

describe('the status of a failure', () => {
  it('is the status of the first request that failed, and nothing else', () => {
    expect(securityFailureStatus(answer(404))).toBe(404);
    expect(securityFailureStatus(new FrodoError('wrapped', answer(500)))).toBe(
      500
    );
    expect(
      securityFailureStatus(
        new FrodoError('wrapped', [answer(500), answer(404)])
      )
    ).toBe(500);
    expect(
      securityFailureStatus(
        Object.assign(new Error('x'), { code: 'ECONNREFUSED' })
      )
    ).toBeUndefined();
    for (const nothing of [
      null,
      undefined,
      'forbidden',
      404,
      {},
      [],
      new Error('Not Found 404'),
    ])
      expect(securityFailureStatus(nothing)).toBeUndefined();
  });

  it('reads own members only and survives a hostile error', () => {
    expect(
      securityFailureStatus(Object.create({ httpStatus: 404 }))
    ).toBeUndefined();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(securityFailureStatus(revoked.proxy)).toBeUndefined();
    const getter = Object.defineProperty(new Error('x'), 'httpStatus', {
      get() {
        throw new Error('boom');
      },
    });
    expect(securityFailureStatus(getter)).toBeUndefined();
  });
});
