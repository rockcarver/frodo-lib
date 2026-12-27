/**
 * Run tests
 *
 *        npm run test:only RequestOutputUtils.timing
 *
 * The time that it takes to mask a request and the answer to it does not depend
 * on the shape of their texts. A body comes from a file and an answer from a
 * server: every expression and every loop that reads them has to read them once.
 * The bounds are CPU time (see `CpuTime.ts`: the least of a few runs, and a run
 * that does not return is interrupted and fails the test), generous, and far
 * under what a function takes that reads a text again for each of its
 * characters, or for each value.
 */
import { AxiosError, AxiosHeaders } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import { leastCpuMilliseconds } from '../test/utils/CpuTime';
import {
  answerWithoutRequestValues,
  maskAnswer,
  maskRequestBody,
  maskRequestUrl,
  scrubberOf,
} from './RequestOutputUtils';
import { holdsSecretMember, redactByShape } from './SensitiveDataUtils';

const LENGTH = 256 * 1024;
const BOUND_MS = 2500;

/** A text of about {@link LENGTH} characters that repeats a unit. */
const many = (unit: string, length = LENGTH) =>
  unit.repeat(Math.ceil(length / unit.length));

const BEGIN = '-----BEGIN PRIVATE KEY-----';

const SHAPES: [string, string][] = [
  [
    'a key begin line, then header names and blanks, and no key',
    `${BEGIN}${many(`DEK-Info:${' '.repeat(8)}`)}!`,
  ],
  [
    'a key begin line, then the other header and tabs',
    `${BEGIN}${many('Proc-Type: \t4, \t ')}!`,
  ],
  ['a key begin line, then blanks', `${BEGIN}${many(' ')}!`],
  ['a key begin line, then written line breaks', `${BEGIN}${many('\\n \\r')}!`],
  [
    'a key begin line, then header values with dashes and commas',
    `${BEGIN}${many('DEK-Info:a,-')} !`,
  ],
  ['many begin lines without a key', many(`${BEGIN} DEK-Info:  `)],
  ['many begin lines with a key', many(`${BEGIN}\nQUJDREVGR0hJSktMTU5PUA==\n`)],
  ['the start of begin lines', many('-----BEGIN ')],
  ['a begin line with a long label', `-----BEGIN ${many('A ')}`],
  ['URL users without a host', many('a://a:')],
  ['URL passwords without an at sign', `a://u:${many('p')}`],
  ['URL schemes', many('ab.+-://')],
  ['one long scheme', many('ab.')],
  ['placeholders not closed', many('a://u:&{')],
  ['braces and colons', many(':{')],
  ['a brace and a long run', `:{${many('a')}`],
  ['a quoted name and blanks', `"password"${many(' ')}`],
  ['quoted names and colons', many('"password" : ')],
  ['quotes', many('"')],
  ['escaped quotes', many('\\"')],
  ['a quote and a long name', `"${many('a')}`],
  ['a form that ends in a blank', `${many('a=1&')} `],
  ['a form with one long value', `a=${many('x')} `],
  ['ampersands and equals', many('&=')],
  ['equals', `${many('=')}x`],
  ['a URL that ends in a blank', `a://${many('x')} `],
  ['double slashes', many('//')],
  ['slashes and letters', many('//a')],
  ['at signs', `//${many('@')}`],
  ['token headers', many('eyJ')],
  ['token parts', many('eyJabcde.')],
  ['Basic words', many('Basic abcdefgh ')],
  ['one long Basic value', `Basic ${many('QUJD')}`],
  ['a long key name', many('credential')],
  ['a list text', many('[1,')],
  ['an object text that does not end', `{"a":"${many('x')}`],
];

/** Runs a function and throws when its CPU time (the least of a few runs) is over the bound. */
function within(label: string, run: () => unknown, bound = BOUND_MS): void {
  const milliseconds = leastCpuMilliseconds(run, bound);
  if (!(milliseconds < bound)) {
    throw new Error(`${label} took ${milliseconds.toFixed(0)} ms of CPU`);
  }
}

/** The error of a request with this body, whose answer says this. */
function requestError(body: unknown, answer: unknown): AxiosError {
  const config = {
    url: '/a',
    headers: new AxiosHeaders(),
    data: typeof body === 'string' ? body : JSON.stringify(body),
  } as any;
  return new AxiosError('failed', 'ERR_BAD_REQUEST', config, undefined, {
    status: 400,
    statusText: 'sample status',
    headers: new AxiosHeaders(),
    config,
    data: answer,
  });
}

describe('masking a text of an adversarial shape', () => {
  test.each(SHAPES)('1: %s: by shape and by member', (_name, text) => {
    within('redactByShape', () => redactByShape(text));
    within('holdsSecretMember', () => holdsSecretMember(text));
    within('maskRequestUrl', () => maskRequestUrl(text));
    within('maskRequestUrl, query', () =>
      maskRequestUrl(`http://h.example.test/a?${text}`)
    );
  });

  test.each(SHAPES)('2: %s: as a body', (_name, text) => {
    within('a text body', () => maskRequestBody(text));
    within('a member', () => maskRequestBody({ note: text }));
    within('a member beside a password', () =>
      maskRequestBody({ password: 'made-up-password', note: text })
    );
    within('a name', () => maskRequestBody({ [text]: 'x' }));
  });

  test.each(SHAPES)('3: %s: as an answer', (_name, text) => {
    const answer = maskAnswer({
      url: '/a',
      data: { password: 'made-up-password' },
      headers: new AxiosHeaders(),
    });
    const plain = maskAnswer({ url: '/a', headers: new AxiosHeaders() });
    within('the answer text', () => answer.text(text));
    within('the answer text, no credential', () => plain.text(text));
    within('the answer headers', () =>
      plain.headers({ link: text, refresh: text, location: text, 'x-a': text })
    );
    within('the thrown message', () =>
      answerWithoutRequestValues(
        requestError({ password: 'made-up-password' }, { message: text })
      )
    );
  });

  test.each(SHAPES)('4: %s: in the error that is thrown', (_name, text) => {
    within('new FrodoError', () =>
      new FrodoError(
        'Error writing',
        requestError({ note: text }, { message: 'sample failure' })
      ).getCombinedMessage()
    );
  });
});

describe('looking for many values in a long answer', () => {
  const values = (make: (index: number) => string, count: number) =>
    Array.from({ length: count }, (_item, index) => make(index));

  test.each<[string, string[], string]>([
    ['many short values', values((i) => `v${i}`, 20000), many('a b ')],
    [
      'many values of eight',
      values((i) => `value-${10 + i}`, 20000),
      many('v '),
    ],
    ['many long values', values((i) => `a-long-value-${i}`, 5000), many('a ')],
    ['one very long value, a short answer', [many('abcdefg.')], 'abcdefg.'],
    ['one very long value, a long answer', [many('ab')], many('ab')],
    ['a value of one character everywhere', ['a'], many('a ')],
    ['values of equals signs', [`x${many('=', 4096)}y`], many('=')],
  ])('%s', (_name, secrets, text) => {
    within('scrubberOf', () => scrubberOf(secrets)(text));
  });
});

describe('masking an answer of many texts', () => {
  // a token of the size a tenant gives, no two parts of it the same
  const token = Array.from({ length: 1500 }, (_item, index) =>
    ((index * 7919) % 36).toString(36)
  ).join('');
  const strings = (count: number) =>
    Array.from(
      { length: count },
      (_item, index) => `field ${index} is not valid`
    );
  const headers = () => new AxiosHeaders({ Authorization: `Bearer ${token}` });
  const error = (answer: unknown, body?: unknown) => {
    const made = requestError(body ?? '', answer);
    made.config.headers = headers();
    return made;
  };

  test.each<[string, unknown]>([
    ['a read', undefined],
    ['a write with a password', { password: 'made-up-password' }],
  ])('1: %s: the search is made once for all of them', (_name, body) => {
    const answer = { message: 'refused', detail: strings(20000) };
    within('the thrown message', () =>
      answerWithoutRequestValues(error(answer, body))
    );
    const curl = maskAnswer(error(answer, body).config);
    within('the answer texts', () => answer.detail.forEach(curl.text));
    within('the answer headers', () =>
      curl.headers(
        Object.fromEntries(
          strings(5000).map((text, index) => [`x-${index}`, text])
        )
      )
    );
  });

  test('2: many failed reads', () => {
    const answer = { message: 'refused', detail: strings(50) };
    within(
      '300 errors',
      () => {
        for (let index = 0; index < 300; index++) {
          new FrodoError('Error reading', error(answer)).getCombinedMessage();
        }
      },
      2 * BOUND_MS
    );
  });

  test('3: a request without a value to hide: the answer is the one that came', () => {
    const answer = { message: 'refused', detail: strings(20000) };
    let written: unknown;
    within('the thrown message', () => {
      written = answerWithoutRequestValues(requestError('', answer));
    });
    expect(written).toBe(answer);
  });
});
