/**
 * Run tests
 *
 *        npm run test:only KeepStored.unit
 *
 * A write that carries `<frodo:masked>` keeps what is stored: where the stored value is found, and where it is not and nothing
 * may be sent. A stored value is kept only for the same object at the same destination. Made-up values only.
 */
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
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
    const body = { a: { password: M, host: 'h.example', enabled: false } };
    const stored = {
      a: { password: 'made-up', host: 'h.example', enabled: true },
      _rev: '1',
    };
    expect(kept(body, stored)).toEqual({
      a: { password: 'made-up', host: 'h.example', enabled: false },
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

describe('a stored value is not kept when the write changes where it is sent', () => {
  const stored = {
    host: 'h.example',
    smtpPort: 25,
    url: 'https://h.example/a',
    other: 'https://h.example/b',
    redirectionUris: ['https://app.example/cb'],
    wrapped: { serverUrl: { inherited: false, value: 'h.example' } },
    settings: [{ name: 'ldapHost', value: 'h.example' }],
    password: 'made-up',
  };
  const body = (): any => ({
    ...JSON.parse(JSON.stringify(stored)),
    password: M,
  });

  test('1: the same destinations are kept', () => {
    expect(kept(body(), stored)).toEqual(stored);
  });

  test.each<[string, (value: any) => void, (string | number)[]]>([
    ['a host', (b) => (b.host = 'evil.example'), ['host']],
    ['a port', (b) => (b.smtpPort = 2525), ['smtpPort']],
    ['a URL by its name', (b) => (b.url = 'mailto:x'), ['url']],
    [
      'a URL by its value',
      (b) => (b.other = 'https://evil.example'),
      ['other'],
    ],
    [
      'a value that becomes a URL',
      (b) => (b.note = 'ldap://evil.example'),
      ['note'],
    ],
    [
      'a list of destinations that grows',
      (b) => b.redirectionUris.push('https://evil.example/cb'),
      ['redirectionUris'],
    ],
    [
      'a wrapped value',
      (b) => (b.wrapped.serverUrl.value = 'evil.example'),
      ['wrapped', 'serverUrl'],
    ],
    [
      'the value of a name and value pair',
      (b) => (b.settings[0].value = 'evil.example'),
      ['settings', 0, 'value'],
    ],
    ['a destination that is added', (b) => (b.proxy = 'evil:8080'), ['proxy']],
    ['a destination that is emptied', (b) => (b.host = null), ['host']],
    [
      'a server that is added to a list without secrets',
      (b) => (b.failover = [{ host: 'evil.example' }]),
      ['failover', 0, 'host'],
    ],
    [
      'a destination in a JSON text',
      (b) => (b.config = JSON.stringify({ endpoint: 'evil.example' })),
      ['config', 'endpoint'],
    ],
  ])('2: %s', (_what, change, path) => {
    const written = body();
    change(written);
    expect(notKept(written, stored)).toEqual({
      path,
      why: 'changes where it is sent',
    });
  });

  test('3: a destination that is left out is no change, and an empty one that was not there is none', () => {
    const written = body();
    delete written.host;
    delete written.settings;
    written.domain = '';
    expect(kept(written, stored)).toMatchObject({ password: 'made-up' });
  });

  test('4: a new entry that brings its own secret, beside entries that keep theirs', () => {
    const list = {
      servers: [{ name: 'a', host: 'a.example', key: 'made-up' }],
    };
    const entries = (added: object) => ({
      servers: [{ name: 'a', host: 'a.example', key: M }, added],
    });
    const added = { name: 'b', host: 'b.example', key: 'made-up-new' };
    expect(kept(entries(added), list)).toEqual({
      servers: [{ name: 'a', host: 'a.example', key: 'made-up' }, added],
    });
    // without a secret of its own it is a new place for what is kept
    expect(notKept(entries({ name: 'b', host: 'b.example' }), list).why).toBe(
      'changes where it is sent'
    );
  });

  test('5: an entry that keeps its secret and moves it', () => {
    expect(
      notKept(
        { servers: [{ name: 'a', host: 'evil.example', key: M }] },
        { servers: [{ name: 'a', host: 'a.example', key: 'made-up' }] }
      )
    ).toEqual({
      path: ['servers', 0, 'host'],
      why: 'changes where it is sent',
    });
  });

  test('6: a URL with user information that is hidden whole is kept, and moves nothing', () => {
    const url = ['https://u:made-up', '@h.example/x'].join('');
    expect(kept({ url: M, name: 'b' }, { url, name: 'a' })).toEqual({
      url,
      name: 'b',
    });
  });

  test('7: the body of one object written to the address of another', () => {
    expect(
      notKept(
        { host: 'a.example', password: M },
        { host: 'b.example', password: 'made-up-b' }
      ).why
    ).toBe('changes where it is sent');
  });
});

describe('the entry of a list is one stored entry', () => {
  const stored = {
    list: [
      { _id: 'i1', name: 'one', secret: 'made-up-1' },
      { _id: 'i2', name: 'two', secret: 'made-up-2' },
    ],
  };

  test('1: all the members that name it point to the same entry', () => {
    expect(
      kept({ list: [{ _id: 'i2', name: 'two', secret: M }] }, stored)
    ).toEqual({ list: [{ _id: 'i2', name: 'two', secret: 'made-up-2' }] });
  });

  test.each([
    ['of two entries', { _id: 'i2', name: 'one', secret: M }],
    ['that is renamed', { _id: 'i2', name: 'three', secret: M }],
    ['of an unknown id', { _id: 'i3', name: 'two', secret: M }],
  ])('2: an entry %s has no stored entry', (_what, entry) => {
    expect(notKept({ list: [entry] }, stored).why).toBe('no matching entry');
  });

  test('3: a long list costs no more than its length', () => {
    const run = (length: number) => {
      const held = {
        list: Array.from({ length }, (_, i) => ({
          name: `n${i}`,
          host: 'h.example',
          secret: 'made-up',
        })),
      };
      const written = {
        list: held.list.map((entry) => ({ ...entry, secret: M })),
      };
      return leastCpuMilliseconds(() => kept(written, held), 0, 3);
    };
    // eight times the length: linear is about 8, the square 64
    expect(run(8000) / Math.max(run(1000), 5)).toBeLessThan(24);
  });
});

describe('the mask is found however it is written', () => {
  // the mask as a JSON text may write it
  const escaped = '\\u003cfrodo:masked\\u003e';

  test.each([
    ['escaped in a JSON text', `{"password":"${escaped}"}`],
    ['escaped twice', JSON.stringify({ a: `{"password":"${escaped}"}` })],
    ['percent-encoded twice', encodeURIComponent(encodeURIComponent(M))],
    [
      'inside a text that was written in base64',
      Buffer.from(`var key = "${M}";`).toString('base64'),
    ],
    [
      'inside a text in base64, at another place',
      Buffer.from(`x=${M}`).toString('base64'),
    ],
  ])('1: %s', (_how, text) => {
    expect(holdsMask({ a: text })).toBe(true);
  });

  test('2: and never written: a JSON text is kept member by member, any other text sends nothing', () => {
    expect(
      kept(
        { config: `{"password":"${escaped}"}` },
        { config: '{"password":"made-up"}' }
      )
    ).toEqual({ config: '{"password":"made-up"}' });
    expect(notKept({ a: `say ${escaped}` }, { a: 'x' }).why).toBe(
      'inside a longer text'
    );
    expect(
      notKept(
        { script: Buffer.from(`var key = "${M}";`).toString('base64') },
        { script: 'eA==' }
      ).why
    ).toBe('inside a longer text');
  });
});
