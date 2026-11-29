/**
 * The rows that the tests of a request path share: what `isRequestSegment` accepts and what it refuses, and the blanks that it
 * refuses at either end of a value. `RequestPathUtils.unit.test.ts` pins the rule with them, and the tests of the ids that the
 * `delete*` functions put into a request take their hostile and their good ids from the same rows, so that the two cannot drift
 * apart. Plain data: no import.
 */

/** Values that are one segment of a request path, one row each. */
export const REQUEST_SEGMENT_ACCEPTED: [string][] = [
  ['x'],
  ['zion-a'],
  ['fr'],
  ['en-US'],
  ['a b'],
  ['a.b'],
  ['..foo'],
  ['foo..'],
  ['a..b'],
  ['...'],
  ['2.2_Agent'],
  ['é'],
  ['€'],
  // a surrogate pair is text, a lone surrogate is not (below)
  ['😀'],
  // a colon is an ordinary character of an id: the removal of `C:` is a rule for the paths of a file system
  ['a:b'],
  ['ABC:x'],
  ['C:'],
  ['x.C:'],
  ['Login:SSO'],
  ['a@b'],
  ['a+b'],
  ['a,b;c=d'],
  ['a$b'],
  ['a{b}'],
  // characters that a request layer escapes, which still make one segment
  ['a"b'],
  ['a<b>'],
  ['a|b'],
  ['a^b'],
  ['a[b]'],
  // zero-width and bidirectional controls are not control characters of the C0 and C1 blocks
  ['a\u200bb'],
  ['a\u202eb'],
  // format characters are accepted, in every position: they travel percent-encoded, so they cannot retarget a request
  ['\u200ba'],
  ['a\u200b'],
  ['\ufeffa'],
  ['a\ufeff'],
  ['a\u180eb'],
  ['a\u202e'],
  // a blank inside a name is part of the name: it is escaped in the request and nothing is cut off
  ['My Schedule'],
  ['a b c'],
  ['a\u00a0b'],
  ['a\u3000b'],
  // a `;` and what follows it are part of the name, unless the name before the first `;` is empty, one dot or two (below)
  ['a;b'],
  ['a;..'],
  ['x;.'],
  ['a;'],
  ['a;;'],
  ['...;'],
  ['a.;'],
  ['.a;b'],
  // dots and a blank, and a letter before the `;`: that is a name, and what follows the `;` is a parameter of it
  ['. a;b'],
  ['.. a;'],
  ['.\u2003a;x'],
  ['..\u00a0a;..'],
  // a format character is not a blank: the request carries it percent-encoded, so dots, a format character and a `;` stay a name
  // (the decision for a format character at the end of a value, in the TSDoc of the function)
  ['..\ufeff;x'],
  ['.\u200b;'],
  ['.\u180e;..'],
];

/** Values that are not one segment of a request path, each with the reason in words. */
export const REQUEST_SEGMENT_REFUSED: [string, string][] = [
  ['', 'empty'],
  ['.', 'the current folder'],
  ['..', 'the parent folder'],
  ['a/b', 'a slash'],
  ['/a', 'a leading slash'],
  ['a/', 'a trailing slash'],
  ['../managed/alpha_user', 'a path to another object'],
  ['x/..', 'a path that goes up'],
  ['a\\b', 'a backslash, which a request layer may read as a slash'],
  ['..\\x', 'a backslash path'],
  ['x?_action=y', 'a query'],
  ['a?b', 'a question mark'],
  ['x#f', 'a fragment'],
  ['a#b', 'a number sign'],
  ['a%2fb', 'an escape of a slash'],
  ['a%2Fb', 'an escape of a slash, in capitals'],
  ['100%', 'a percent sign'],
  ['%2e%2e', 'an escape of the parent folder'],
  ['a\u0000b', 'a null character'],
  ['a\tb', 'a tab'],
  ['a\nb', 'a line feed'],
  ['a\rb', 'a carriage return'],
  ['a\u001fb', 'the last control character of the C0 block'],
  ['a\u007fb', 'DEL'],
  ['a\u0080b', 'the first control character of the C1 block'],
  ['a\u0085b', 'a control character of the C1 block'],
  ['a\u009fb', 'the last control character of the C1 block'],
  [' ', 'a space'],
  ['. ', 'the current folder and a space, which the URL parser cuts off'],
  ['.. ', 'the parent folder and a space, which the URL parser cuts off'],
  ['..  ', 'the parent folder and two spaces'],
  ['a ', 'a space at the end'],
  [' a', 'a space at the start'],
  [' a ', 'a space at both ends'],
  ['..;', 'the parent folder with a path parameter'],
  ['.;', 'the current folder with a path parameter'],
  ['..;x=y', 'the parent folder with a path parameter that has a value'],
  ['.;x', 'the current folder with a path parameter that has a name'],
  [';', 'a path parameter and no name before it'],
  [';..', 'a path parameter that is the parent folder and no name before it'],
  [';x', 'a path parameter that has a name and no name before it'],
  [';x=y', 'a path parameter that has a value and no name before it'],
  [';;', 'two empty path parameters'],
  ['.. ;x', 'the parent folder, a space and a path parameter that has a name'],
  [
    '. ;..',
    'the current folder, a space and a path parameter that is the parent folder',
  ],
  ['.\u2003;', 'the current folder, an em space and a path parameter'],
  ['..\u00a0;', 'the parent folder, a no-break space and a path parameter'],
  [
    '..\u3000;x',
    'the parent folder, an ideographic space and a path parameter that has a name',
  ],
  ['..  ;x', 'the parent folder, two spaces and a path parameter'],
  ['..\u2028;', 'the parent folder, a line separator and a path parameter'],
  [
    `.${' '.repeat(50)};`,
    'the current folder, fifty spaces and a path parameter',
  ],
  [
    `..${'\u3000'.repeat(50)};x`,
    'the parent folder, fifty ideographic spaces and a path parameter that has a name',
  ],
  [
    '. \u00a0\u3000;x=y',
    'the current folder, three blanks of three kinds and a path parameter',
  ],
  [
    '..;..',
    'the parent folder with a path parameter that is the parent folder',
  ],
  ['\ud800', 'a lone high surrogate'],
  ['\udc00', 'a lone low surrogate'],
  ['x\ud800', 'a lone high surrogate at the end'],
  ['\udbffx', 'a lone high surrogate at the start'],
  ['a\udc00b', 'a lone low surrogate in the middle'],
];

// a blank at either end: the WHATWG URL parser removes the spaces and the control characters at the end of a URL, so `uilocale/.. `
// is the request for `uilocale/..`; the other blanks are refused for the same reason (a server or a proxy may cut them off too)
export const REQUEST_SEGMENT_BLANKS: [string, string][] = [
  ['\u0020', 'a space'],
  ['\u00a0', 'a no-break space'],
  ['\u1680', 'an Ogham space mark'],
  ...Array.from({ length: 11 }, (_, index): [string, string] => [
    String.fromCharCode(0x2000 + index),
    `a space of U+${(0x2000 + index).toString(16)}`,
  ]),
  ['\u2028', 'a line separator'],
  ['\u2029', 'a paragraph separator'],
  ['\u202f', 'a narrow no-break space'],
  ['\u205f', 'a medium mathematical space'],
  ['\u3000', 'an ideographic space'],
];
