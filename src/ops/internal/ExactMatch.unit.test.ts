/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/ExactMatch
 *
 * The comparison that a `delete*` function runs on the answer of a lookup that was sent with a typed value: of the objects that the
 * lookup answered it keeps the ones whose key is exactly the typed value, and nothing else. Hermetic: no file is read or written,
 * no network, no state.
 */
import { importSpecifiersOf } from '../../test/exportFileFormat/importsOf';
import { keepExactMatches } from './ExactMatch';

type Thing = { id?: unknown; label?: string };
const byId = (thing: Thing) => thing.id;

describe('keepExactMatches', () => {
  it('keeps the candidate whose key is the wanted value', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    const kept = keepExactMatches([a, b], 'a', byId);
    expect(kept).toEqual([a]);
    expect(kept[0]).toBe(a);
  });

  it('keeps nothing when no key is the wanted value', () => {
    expect(keepExactMatches([{ id: 'a' }, { id: 'b' }], 'c', byId)).toEqual([]);
  });

  it('keeps nothing of an empty answer', () => {
    expect(keepExactMatches([], 'a', byId)).toEqual([]);
  });

  it('keeps every candidate with the key, in the order of the answer', () => {
    const first = { id: 'a', label: 'first' };
    const other = { id: 'b' };
    const second = { id: 'a', label: 'second' };
    const kept = keepExactMatches([first, other, second], 'a', byId);
    expect(kept).toEqual([first, second]);
    expect(kept[0]).toBe(first);
    expect(kept[1]).toBe(second);
  });

  it('reads the key through the function it is given', () => {
    const things = [{ uuid: 'u1' }, { uuid: 'u2' }];
    expect(keepExactMatches(things, 'u2', (t) => t.uuid)).toEqual([
      { uuid: 'u2' },
    ]);
  });

  describe('a key that only looks like the wanted value is not kept', () => {
    it.each([
      ['another case', 'A', 'a'],
      ['another case, the other way round', 'a', 'A'],
      ['a blank at the end', 'a ', 'a'],
      ['a blank at the start', ' a', 'a'],
      ['a longer key that starts with the value', 'ab', 'a'],
      ['a shorter key', 'a', 'ab'],
      ['a key that holds the value', 'xay', 'a'],
      ['a key that the value matches as a pattern', 'abc', 'a.c'],
      ['a key that the value matches as a wildcard', 'abc', 'a*'],
      ['a key that the value matches as an expression', 'abc', '^(?!x).*'],
    ])('%s', (_what, key, wanted) => {
      expect(keepExactMatches([{ id: key }], wanted, byId)).toEqual([]);
    });
  });

  it('does not read a value that holds a quote or an operator as anything but text', () => {
    const typed = "a' or _id pr or '";
    const tenant = [{ id: 'a' }, { id: 'b' }, { id: typed }];
    expect(keepExactMatches(tenant, typed, byId)).toEqual([{ id: typed }]);
    expect(keepExactMatches(tenant.slice(0, 2), typed, byId)).toEqual([]);
  });

  it('does not take a key that is not a string for the wanted text', () => {
    expect(keepExactMatches([{ id: 1 }], '1', byId)).toEqual([]);
    expect(keepExactMatches([{ id: true }], 'true', byId)).toEqual([]);
    expect(keepExactMatches([{ id: ['a'] }], 'a', byId)).toEqual([]);
    expect(keepExactMatches([{ id: null }], 'null', byId)).toEqual([]);
  });

  it('keeps nothing when the wanted value is not text, also for a candidate that has no key', () => {
    const noKey = { label: 'no id' };
    expect(
      keepExactMatches([noKey, { id: null }], undefined as never, byId)
    ).toEqual([]);
    expect(keepExactMatches([noKey], null as never, byId)).toEqual([]);
    expect(keepExactMatches([{ id: 1 }], 1 as never, byId)).toEqual([]);
  });

  it('keeps a candidate with an empty key only for the empty text', () => {
    const empty = { id: '' };
    expect(keepExactMatches([empty, { id: 'a' }], '', byId)).toEqual([empty]);
    expect(keepExactMatches([empty], 'a', byId)).toEqual([]);
    expect(keepExactMatches([{ label: 'no id' }], '', byId)).toEqual([]);
  });

  it('does not change what it is given and answers a new list', () => {
    const candidates = [{ id: 'a' }, { id: 'b' }, { id: 'a' }];
    const copy = candidates.map((c) => ({ ...c }));
    const kept = keepExactMatches(candidates, 'a', byId);
    expect(candidates).toEqual(copy);
    expect(kept).not.toBe(candidates);
    expect(candidates).toHaveLength(3);
  });

  it('is a module of its own that imports nothing and exports the comparison only', async () => {
    expect(importSpecifiersOf('src/ops/internal/ExactMatch.ts')).toEqual([]);
    const module = await import('./ExactMatch');
    expect(Object.keys(module)).toEqual(['keepExactMatches']);
  });
});
