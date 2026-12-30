/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ScriptOps.requireBlanks
 *
 * A script loads a library script with `require('x')`, also written with blanks, `require( 'x' )`. One function reads the
 * reference for the pulls, the journey and script exports and the applications push, so that none of them leaves the library
 * script out (https://github.com/rockcarver/frodo-lib/issues/1442).
 */
import { describe, expect, it } from '@jest/globals';
import { getLibraryScriptNames } from './ScriptOps';

const namesOf = (script: string) =>
  getLibraryScriptNames({ script: script.split('\n') } as any);

describe('the library scripts that a script requires', () => {
  it.each([
    ['no blanks', "var a = require('zion');", ['zion']],
    ['blanks inside the brackets', "var a = require( 'zion' );", ['zion']],
    ['blanks and double quotes', 'require(   "zion"\t)', ['zion']],
    ['a blank before the bracket', "require ('zion')", ['zion']],
    ['a name on a line of its own', "require(\n  'zion'\n)", ['zion']],
    [
      'two on one line',
      "require( 'zion' ); require('matrix')",
      ['zion', 'matrix'],
    ],
    ['a name with a quote in it', 'require("neo\'s")', ["neo's"]],
    ['a variable, which names nothing', 'require( name )', []],
  ])('are read with %s', (_what, script, names) => {
    expect(namesOf(script)).toEqual(names);
  });
});
