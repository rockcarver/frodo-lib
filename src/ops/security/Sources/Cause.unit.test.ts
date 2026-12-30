import { FrodoError } from '../../FrodoError';
import {
  securityIsNotFound,
  securityReadFailure,
  securityWriteFailureCause,
} from './Cause';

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

  describe('names a code only when it is one that is known', () => {
    it.each([
      'ECONNREFUSED',
      'ECONNRESET',
      'ECONNABORTED',
      'ENOTFOUND',
      'ETIMEDOUT',
      'EAI_AGAIN',
      'EPIPE',
      'EHOSTUNREACH',
      'ENETUNREACH',
      'ERR_NETWORK',
    ])('names the network code %s', (code) => {
      expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(
        `${BASE} (${code})`
      );
    });

    it.each([
      'CERT_HAS_EXPIRED',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ])('names the certificate code %s', (code) => {
      expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(
        `${BASE} (${code})`
      );
    });

    it('names every code of the library, with the status when there is one', () => {
      for (const code of FrodoError.codes) {
        expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(
          `${BASE} (${code})`
        );
        expect(messageOf(answer(403, { code }))).toBe(
          `${BASE} (HTTP 403, ${code})`
        );
      }
    });

    it.each([
      ['a secret that is shaped like a code', 'SECRETTOKEN123'],
      ['a key that is shaped like a code', 'AKIAIOSFODNN7EXAMPLE'],
      ['a word that names a password', 'PASSWORD_HUNTER2'],
      ['a code of the client that is not on the list', 'ERR_BAD_RESPONSE'],
      ['a known code in lower case', 'econnrefused'],
      ['a known code with a blank', 'ECONNREFUSED '],
      ['a known code with a suffix', 'ECONNREFUSED2'],
      ['a known code with a prefix', 'XECONNREFUSED'],
    ])('names no code that is %s', (_name, code) => {
      expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(BASE);
      expect(messageOf(answer(500, { code }))).toBe(`${BASE} (HTTP 500)`);
      expect(
        messageOf(
          Object.assign(new Error('x'), {
            originalErrors: [Object.assign(new Error('y'), { code })],
          })
        )
      ).toBe(BASE);
    });

    it('does not take the name of a member of Object.prototype for a known code', () => {
      for (const code of ['constructor', 'toString', '__proto__', 'valueOf'])
        expect(messageOf(Object.assign(new Error('x'), { code }))).toBe(BASE);
    });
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

    it('never runs an accessor of the failure, and reads no member that an accessor holds', () => {
      let runs = 0;
      const accessor = (holder: object, name: string, value: unknown) =>
        Object.defineProperty(holder, name, {
          enumerable: true,
          get() {
            runs++;
            return value;
          },
        });
      const response = accessor({}, 'status', 404);
      const cases: Record<string, Error> = {
        'a status in a response': Object.assign(new Error('x'), { response }),
        'a response': accessor(new Error('x'), 'response', { status: 404 }),
        'an httpStatus': accessor(new Error('x'), 'httpStatus', 404),
        'a library code': accessor(
          new Error('x'),
          'code',
          'OPERATION_NOT_AVAILABLE'
        ),
        'a transport code': accessor(new Error('x'), 'code', 'ECONNREFUSED'),
        'the list of wrapped errors': accessor(
          new Error('x'),
          'originalErrors',
          [answer(404)]
        ),
        'an element of the list of wrapped errors': Object.assign(
          new Error('x'),
          { originalErrors: accessor([], 0, answer(404)) }
        ),
      };
      for (const [name, failure] of Object.entries(cases)) {
        runs = 0;
        // an accessor that holds a value is no answer: nothing is read from it, nothing is run
        expect({ name, text: messageOf(failure) }).toEqual({
          name,
          text: BASE,
        });
        expect({ name, found: securityIsNotFound(failure) }).toEqual({
          name,
          found: false,
        });
        expect({ name, runs }).toEqual({ name, runs: 0 });
      }
    });

    it('keeps a cause that has no accessor as the cause, with the fields that the error takes from it', () => {
      const cause = answer(404, { code: 'ECONNREFUSED' });
      const failure = securityReadFailure(BASE, cause);
      const plain = new FrodoError(`${BASE} (HTTP 404)`, cause);
      expect(failure.originalErrors).toEqual([cause]);
      expect(failure.originalErrors[0]).toBe(cause);
      for (const field of [
        'httpStatus',
        'httpCode',
        'httpMessage',
        'isHttpError',
      ] as const)
        expect(failure[field]).toEqual(plain[field]);
    });

    it('does not keep a cause that has an accessor, so that the error does not run it', () => {
      let runs = 0;
      const response = Object.defineProperty({ data: {} }, 'status', {
        enumerable: true,
        get() {
          runs++;
          return 404;
        },
      });
      const failure = securityReadFailure(
        BASE,
        Object.assign(new Error('x'), { response })
      );
      expect(failure.message).toBe(BASE);
      expect(failure.originalErrors).toEqual([]);
      expect(runs).toBe(0);
    });

    describe('leaves the cause out when an accessor sits on a member that the FrodoError constructor reads', () => {
      let runs = 0;
      beforeEach(() => {
        runs = 0;
      });
      /** Replace the member of the holder by an accessor that counts how often it runs. */
      const trap = <T extends object>(holder: T, name: string): T =>
        Object.defineProperty(holder, name, {
          enumerable: true,
          configurable: true,
          get() {
            runs++;
            return undefined;
          },
        });
      /** A failure that carries the answer as plain values: the text is the same with or without it as the cause. */
      const plain = (): Error & {
        response: { status: number; data: Record<string, string> };
        proxyFailure: { code: string };
      } =>
        Object.assign(new Error('x'), {
          httpStatus: 500,
          response: {
            status: 500,
            data: {
              message: 'm',
              detail: 'd',
              error: 'e',
              reason: 'r',
              error_description: 'ed',
            },
          },
          proxyFailure: { code: 'PROXY_FAILURE' },
        });

      it.each([
        ['name', () => trap(plain(), 'name')],
        ['code', () => trap(plain(), 'code')],
        ['response', () => trap(plain(), 'response')],
        [
          'status of the response',
          () => {
            const failure = plain();
            trap(failure.response, 'status');
            return failure;
          },
        ],
        [
          'data of the response',
          () => {
            const failure = plain();
            trap(failure.response, 'data');
            return failure;
          },
        ],
        ...['message', 'detail', 'error', 'reason', 'error_description'].map(
          (member): [string, () => Error] => [
            `${member} of the data of the response`,
            () => {
              const failure = plain();
              trap(failure.response.data, member);
              return failure;
            },
          ]
        ),
        ['proxyFailure', () => trap(plain(), 'proxyFailure')],
        [
          'code of the proxyFailure',
          () => {
            const failure = plain();
            trap(failure.proxyFailure, 'code');
            return failure;
          },
        ],
      ])('of a single failure: %s', (_member, make) => {
        const failure = securityReadFailure(BASE, make());
        // the text comes from the plain values, and the failure is not kept
        expect(failure.message).toBe(`${BASE} (HTTP 500)`);
        expect(failure.originalErrors).toEqual([]);
        expect(runs).toBe(0);
      });

      it.each([
        [
          'the first of a list',
          () => {
            const list = [plain(), plain()];
            trap(list, '0');
            return list;
          },
        ],
        [
          'a later one of a list',
          () => {
            const list = [plain(), plain(), plain()];
            trap(list, '2');
            return list;
          },
        ],
        [
          'the proxyFailure of a later one of a list',
          () => [plain(), trap(plain(), 'proxyFailure')],
        ],
        [
          'the code of the proxyFailure of a later one of a list',
          () => {
            const later = plain();
            trap(later.proxyFailure, 'code');
            return [plain(), later];
          },
        ],
        [
          'the proxyFailure of the first of a list',
          () => [trap(plain(), 'proxyFailure'), plain()],
        ],
        [
          'a list that is longer than the search goes',
          () => {
            const list = Array.from({ length: 40 }, plain);
            trap(list[39], 'proxyFailure');
            return list;
          },
        ],
      ])('of a list of failures: %s', (_member, make) => {
        const failure = securityReadFailure(BASE, make());
        expect(failure.originalErrors).toEqual([]);
        expect(runs).toBe(0);
      });

      it('does not keep a list that is longer than the search goes, whatever it holds, and keeps one that is not', () => {
        const long = Array.from({ length: 33 }, plain);
        expect(securityReadFailure(BASE, long).originalErrors).toEqual([]);
        const sparse = new Array(2 ** 32 - 1);
        expect(securityReadFailure(BASE, sparse).originalErrors).toEqual([]);
        const limit = Array.from({ length: 32 }, plain);
        expect(securityReadFailure(BASE, limit).originalErrors).toEqual(limit);
      });

      it('keeps a list and a failure whose members are all plain values', () => {
        const list = [plain(), plain()];
        expect(securityReadFailure(BASE, list).originalErrors).toEqual(list);
        const single = plain();
        expect(securityReadFailure(BASE, single).originalErrors).toEqual([
          single,
        ]);
      });
    });

    it('still reads the members that are plain values next to an accessor', () => {
      let runs = 0;
      const failure = Object.defineProperty(
        Object.assign(new Error('x'), { httpStatus: 404 }),
        'code',
        {
          enumerable: true,
          get() {
            runs++;
            return 'ECONNREFUSED';
          },
        }
      );
      expect(messageOf(failure)).toBe(`${BASE} (HTTP 404)`);
      expect(runs).toBe(0);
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

describe('a failure that is a not-found', () => {
  const wrapped = (...causes: Error[]) => new FrodoError('wrapped', causes);

  it.each([
    ['an answer of 404', answer(404)],
    [
      'an error that only has the status 404',
      Object.assign(new Error('x'), { httpStatus: 404 }),
    ],
    ['a FrodoError over the answer', new FrodoError('wrapped', answer(404))],
    [
      'a FrodoError over a FrodoError over the answer',
      new FrodoError('outer', new FrodoError('inner', answer(404))),
    ],
    [
      'a failure that wraps two answers of 404',
      wrapped(answer(404), answer(404)),
    ],
  ])('is one: %s', (_name, failure) => {
    expect(securityIsNotFound(failure)).toBe(true);
  });

  it.each([
    ['400', 400],
    ['401', 401],
    ['403', 403],
    ['405', 405],
    ['408', 408],
    ['409', 409],
    ['410', 410],
    ['429', 429],
    ['500', 500],
    ['502', 502],
  ])('is not one for the status %s', (_name, status) => {
    expect(securityIsNotFound(answer(status))).toBe(false);
    expect(securityIsNotFound(new FrodoError('wrapped', answer(status)))).toBe(
      false
    );
    expect(
      securityIsNotFound(Object.assign(new Error('x'), { httpStatus: status }))
    ).toBe(false);
  });

  it.each([
    ['a 404 and a server error', wrapped(answer(404), answer(500))],
    ['a server error and a 404', wrapped(answer(500), answer(404))],
    ['a 404 and a plain error', wrapped(answer(404), new Error('x'))],
    ['a refusal and a 404', wrapped(answer(403), answer(404))],
    [
      'a 404 as the status of a wrapper that wraps a 404 and another failure',
      Object.assign(wrapped(answer(404), answer(500)), { httpStatus: 404 }),
    ],
    ['no status', new Error('Not Found 404')],
    [
      'a code and no status',
      Object.assign(new Error('x'), { code: 'ECONNREFUSED' }),
    ],
  ])('is not one for %s', (_name, failure) => {
    expect(securityIsNotFound(failure)).toBe(false);
  });

  it.each([null, undefined, 'forbidden', 404, {}, [], () => 404])(
    'is not one for a value that is no failure: %p',
    (value) => {
      expect(securityIsNotFound(value)).toBe(false);
    }
  );

  it('reads own members that are values, and survives a hostile failure', () => {
    expect(securityIsNotFound(Object.create({ httpStatus: 404 }))).toBe(false);
    expect(
      securityIsNotFound(Object.create({ response: { status: 404 } }))
    ).toBe(false);
    expect(
      securityIsNotFound(Object.assign(new Error('x'), { httpStatus: '404' }))
    ).toBe(false);
    expect(
      securityIsNotFound(Object.assign(new Error('x'), { httpStatus: 404.5 }))
    ).toBe(false);
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(securityIsNotFound(revoked.proxy)).toBe(false);
    expect(
      securityIsNotFound(
        Object.assign(new Error('x'), { originalErrors: [revoked.proxy] })
      )
    ).toBe(false);
    const getter = Object.defineProperty(new Error('x'), 'httpStatus', {
      get() {
        return 404;
      },
    });
    expect(securityIsNotFound(getter)).toBe(false);
    const loop = new Error('loop') as Error & { originalErrors: unknown[] };
    loop.originalErrors = [loop];
    expect(securityIsNotFound(loop)).toBe(false);
  });

  it('looks a few layers deep and a few errors wide', () => {
    const chain = (layers: number): Error => {
      let failure: Error = answer(404);
      for (let layer = 0; layer < layers; layer++)
        failure = Object.assign(new Error('layer'), {
          originalErrors: [failure],
        });
      return failure;
    };
    expect(securityIsNotFound(chain(6))).toBe(true);
    expect(securityIsNotFound(chain(7))).toBe(false);
    expect(
      securityIsNotFound(
        wrapped(...Array.from({ length: 31 }, () => answer(404)))
      )
    ).toBe(true);
    expect(
      securityIsNotFound(
        wrapped(...Array.from({ length: 33 }, () => answer(404)))
      )
    ).toBe(false);
    expect(
      securityIsNotFound(
        Object.assign(new Error('x'), {
          originalErrors: new Array(2 ** 32 - 1),
        })
      )
    ).toBe(false);
  });
});

/** What a request that the platform refused looks like, with a message in its answer. */
const refused = (message: unknown, status = 400): Error =>
  Object.assign(answer(status), {
    name: 'AxiosError',
    response: { status, data: { code: status, message } },
  });

describe('what the platform said to a write that it refused', () => {
  it('names the status and the message, also under layers of FrodoError', () => {
    const expected = ' (HTTP 400: Invalid attribute specified)';
    const request = refused('Invalid attribute specified.');
    expect(securityWriteFailureCause(request)).toBe(expected);
    expect(
      securityWriteFailureCause(
        new FrodoError('outer', new FrodoError('inner', request))
      )
    ).toBe(expected);
  });

  it('names the status alone when the answer has no message that is a text', () => {
    for (const message of [undefined, null, 7, {}, ['no'], '', '  . '])
      expect(securityWriteFailureCause(refused(message, 500))).toBe(
        ' (HTTP 500)'
      );
  });

  it('names the code of the transport when there is no answer, and nothing when the failure says nothing', () => {
    expect(
      securityWriteFailureCause(
        new FrodoError(
          'outer',
          Object.assign(new Error('x'), { code: 'ECONNRESET' })
        )
      )
    ).toBe(' (ECONNRESET)');
    for (const nothing of [null, undefined, 'no', 7, {}, [], new Error('x')])
      expect(securityWriteFailureCause(nothing)).toBe('');
  });

  it('is one line with no control character, with secrets masked, and cut', () => {
    const said = securityWriteFailureCause(
      refused(
        'first\r\nsecond\u001b[0m\u2028third\u202e Bearer placeholder-token-0001 ' +
          'y'.repeat(10_000)
      )
    );
    expect(said).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(said).toContain('(HTTP 400: first second [0m third Bearer ***');
    expect(said).not.toContain('placeholder-token-0001');
    expect(said.length).toBeLessThan(4200);
  });

  it('runs no accessor and does not throw on a failure that cannot be read', () => {
    let runs = 0;
    const getter = () => {
      runs += 1;
      throw new Error('ran');
    };
    const data = Object.defineProperty({}, 'message', {
      enumerable: true,
      get: getter,
    });
    const hostile = Object.assign(new Error('x'), {
      name: 'AxiosError',
      response: { status: 400, data },
    });
    expect(securityWriteFailureCause(hostile)).toBe(' (HTTP 400)');
    expect(
      securityWriteFailureCause(
        Object.defineProperty(new Error('x'), 'response', { get: getter })
      )
    ).toBe('');
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(securityWriteFailureCause(revoked.proxy)).toBe('');
    // a list of causes with nothing in its first place
    expect(
      securityWriteFailureCause(
        Object.assign(new Error('x'), { originalErrors: new Array(3) })
      )
    ).toBe('');
    expect(runs).toBe(0);
  });
});
