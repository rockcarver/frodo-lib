/**
 * Run tests
 *
 *        npm run test:only KeepStored.unit
 *
 * A write that carries `<frodo:masked>` keeps what is stored: where the stored value is found, and where it is not and nothing
 * may be sent. Made-up values only.
 */
import { holdsMask, keepStoredValues, maskInsideText } from './KeepStored';
import { MASKED_VALUE as M } from './MaskResults';

const B64 = Buffer.from(M).toString('base64');

const kept = (body: unknown, stored: unknown) => {
  const result = keepStoredValues(body, stored);
  if ('notKept' in result) {
    throw new Error(`not kept: ${result.notKept.why}`);
  }
  return result.body;
};

const notKept = (body: unknown, stored: unknown) => {
  const result = keepStoredValues(body, stored);
  if (!('notKept' in result)) throw new Error('was kept');
  return result.notKept;
};

describe('whether a value carries the mask', () => {
  test.each([
    ['as a value', { a: [{ b: M }] }],
    ['inside a longer text', { a: `x ${M} y` }],
    ['as the name of a member', { [M]: 1 }],
    ['in base64, as a script or a secret is sent', { script: B64 }],
    [
      'percent-encoded, as a posted form has it',
      `a=1&b=${encodeURIComponent(M)}`,
    ],
    ['in bytes', Buffer.from(`{"a":"${M}"}`)],
    ['in the parameters of a form', new URLSearchParams({ a: M })],
  ])('1: %s', (_how, value) => {
    expect(holdsMask(value)).toBe(true);
  });

  test('2: not for anything else', () => {
    expect(holdsMask({ a: '<redacted>', b: [null, 1, true, 'frodo'] })).toBe(
      false
    );
    expect(holdsMask(undefined)).toBe(false);
  });
});

describe('the stored value of the same object takes the place of the mask', () => {
  test('1: by the names of the members', () => {
    const body = { a: { password: M, host: 'new.example' } };
    const stored = {
      a: { password: 'made-up', host: 'old.example' },
      _rev: '1',
    };
    expect(kept(body, stored)).toEqual({
      a: { password: 'made-up', host: 'new.example' },
    });
    expect(body.a.password).toBe(M);
  });

  test('2: whatever kind of value is stored', () => {
    expect(kept({ password: M }, { password: 12 })).toEqual({ password: 12 });
    expect(kept({ script: M }, { script: 'c3R1ZmY=' })).toEqual({
      script: 'c3R1ZmY=',
    });
    expect(kept({ jwkSet: M }, { jwkSet: { keys: [] } })).toEqual({
      jwkSet: { keys: [] },
    });
  });

  test('3: also where the library wrote the mask in base64', () => {
    expect(kept({ script: B64 }, { script: 'c3R1ZmY=' })).toEqual({
      script: 'c3R1ZmY=',
    });
  });

  test('4: in an entry of a list that is told by its name, whatever the order', () => {
    const body = {
      servers: [
        { name: 'b', key: M },
        { name: 'a', key: M },
      ],
    };
    const stored = {
      servers: [
        { name: 'a', key: 'made-up-a' },
        { name: 'b', key: 'made-up-b' },
      ],
    };
    expect(kept(body, stored)).toEqual({
      servers: [
        { name: 'b', key: 'made-up-b' },
        { name: 'a', key: 'made-up-a' },
      ],
    });
  });

  test('5: in an entry without a name, at its place, when nothing else of it changed', () => {
    const body = { list: [{ url: 'u1', secret: M }] };
    const stored = { list: [{ url: 'u1', secret: 'made-up', extra: 1 }] };
    expect(kept(body, stored)).toEqual({
      list: [{ url: 'u1', secret: 'made-up' }],
    });
  });

  test('6: in a list of values, at its place', () => {
    expect(kept({ secret: ['a', M] }, { secret: ['a', 'made-up'] })).toEqual({
      secret: ['a', 'made-up'],
    });
  });

  test('7: in a JSON text, member by member', () => {
    expect(
      kept(
        { config: JSON.stringify({ password: M, a: 2 }) },
        { config: JSON.stringify({ password: 'made-up', a: 1 }) }
      )
    ).toEqual({ config: JSON.stringify({ password: 'made-up', a: 2 }) });
  });

  test('8: a member called __proto__ stays a member', () => {
    const body = JSON.parse(`{"__proto__": {"password": "${M}"}}`);
    const stored = JSON.parse('{"__proto__": {"password": "made-up"}}');
    expect(JSON.stringify(kept(body, stored))).toBe(
      '{"__proto__":{"password":"made-up"}}'
    );
  });
});

describe('nothing is kept, and so nothing is sent', () => {
  test.each([
    ['the stored object has no such member', { password: M }, {}],
    ['the stored value is null', { password: M }, { password: null }],
    ['the stored value is empty', { password: M }, { password: '' }],
    ['the stored value is the mask', { password: M }, { password: M }],
    ['there is no stored object', { password: M }, undefined],
    ['the member is only inherited', { toString: M }, {}],
  ])('1: %s', (_how, body, stored) => {
    expect(notKept(body, stored).why).toBe('no stored value');
  });

  test('2: the mask stands inside a longer text', () => {
    expect(
      notKept({ url: `https://u:${M}@host` }, { url: 'https://u:p@host' })
    ).toEqual({ path: ['url'], why: 'inside a longer text' });
    expect(notKept({ [`a${M}`]: 1 }, {}).why).toBe('inside a longer text');
  });

  test.each([
    [
      'two entries of one name',
      [
        { name: 'a', key: M },
        { name: 'a', key: M },
      ],
      [{ name: 'a', key: 'made-up' }],
    ],
    [
      'an entry of a new name',
      [{ name: 'new', key: M }],
      [{ name: 'a', key: 'made-up' }],
    ],
    [
      'an entry without a name that changed',
      [{ url: 'other', secret: M }],
      [{ url: 'u1', secret: 'made-up' }],
    ],
    [
      'a list without names that grew',
      [{ secret: M }, { secret: 'x' }],
      [{ secret: 'made-up' }],
    ],
  ])('3: %s', (_how, body, stored) => {
    expect(notKept({ list: body }, { list: stored }).why).toBe(
      'no matching entry'
    );
  });
});

describe('the arguments of a call', () => {
  test('1: the mask as a whole value is no fault, in a JSON text either', () => {
    expect(
      maskInsideText({
        a: [M],
        content: JSON.stringify({ password: M }),
      })
    ).toBeUndefined();
  });

  test('2: the mask inside a longer text is, and its place is told', () => {
    expect(maskInsideText({ a: [{ b: `${M}-2` }] })).toEqual(['a', 0, 'b']);
    expect(
      maskInsideText({ content: JSON.stringify({ x: `p=${M}` }) })
    ).toEqual(['content', 'x']);
    expect(maskInsideText({ [`k ${M}`]: 1 })).toEqual([`k ${M}`]);
  });
});
