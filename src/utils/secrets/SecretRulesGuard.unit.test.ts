/**
 * Run tests
 *
 *        npm run test:only SecretRulesGuard
 *
 * What counts as a secret is said in one module, `src/utils/secrets`. This test reads every source of the library and fails on
 * a list of secret names, or an expression that looks for a secret, outside that module: a second list is one that is not
 * corrected when the first one is.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The folder `src`. */
const SRC = fileURLToPath(new URL('../..', import.meta.url));

/** The module that holds the rules. */
const MODULE = 'utils/secrets/';

/** Folders that hold no rule of the library: tests with their data, and vendored code. */
const SKIPPED = new Set(['test', 'ext']);

/** A word that an expression for a secret holds. */
const SECRET_WORD =
  /passw(?:or)?d|passwd|secret|passphrase|credential|token|api_?key|private[-_ ]?key|PRIVATE KEY|eyJ|AAJTSQ|bearer|cookie/i;

/** A text that is the name of a secret: the whole text is one word that is, or ends in, such a name. */
const SECRET_NAME =
  /^[\w.$-]*?(?:password|passwd|secret|passphrase|credentials?|token|api_?-?key|private_?-?key|authorization|cookie|csrf|authid|assertion|jwk|jwks|jwkset)$/i;

/**
 * What a list or an expression outside the module may say although it holds such a word, by the file it stands in: none of
 * them decides whether a value is a secret.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  // values of parameters, names of methods, of domains, of paging members and of error codes
  'mcp/CapabilityMetadata.ts': ['opaque-cookie-token'],
  'mcp/CapabilityRegistry.ts': ['createInstanceWithAccessToken'],
  'mcp/ProfileRegistry.ts': ['cloud.secret'],
  'mcp/ToolRuntime.ts': ['nextPageToken', 'pageToken', 'pageCookie'],
  'ops/FrodoError.ts': ['LOGIN_NO_STORED_PASSWORD'],
  // the grant type, the response type, and the properties that an authentication type of a remote proxy needs
  'ops/AdminOps.ts': ['client_credentials'],
  'ops/RemoteProxyOps.ts': [
    'client_credentials',
    'token',
    'password',
    'clientSecret',
  ],
  // the name of a folder of a file set, and the members of an entry of the journal
  'ops/internal/FileSetEngine.ts': ['authorization'],
  'ops/security/Journal.ts': ['credential,revertedCredential'],
  // the attributes of a CIMD profile, the grant types, and the attributes that the server refuses
  'utils/CIMDProfileValidationUtils.ts': [
    'jwks',
    'client_credentials,refresh_token',
    'client_secret,userpassword',
  ],
};

type Finding = { line: number; text: string };

/** The lists of secret names and the expressions for secrets of one source. */
function secretRulesOf(name: string, text: string): Finding[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const found: Finding[] = [];
  const add = (node: ts.Node, written: string) =>
    found.push({
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      text: written.replace(/\s+/g, ' '),
    });
  const visit = (node: ts.Node) => {
    if (
      ts.isRegularExpressionLiteral(node) &&
      SECRET_WORD.test(node.text.replace(/\\[bsdw]/g, ' '))
    ) {
      add(node, node.text);
    }
    if (
      (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
      node.expression.getText() === 'RegExp' &&
      SECRET_WORD.test(node.getText())
    ) {
      add(node, node.getText());
    }
    if (ts.isArrayLiteralExpression(node)) {
      const names = node.elements
        .filter(ts.isStringLiteralLike)
        .map((element) => element.text)
        .filter((element) => SECRET_NAME.test(element));
      if (names.length) add(node, names.join(','));
    }
    // a list that is written as one text and split
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'split' &&
      ts.isStringLiteralLike(node.expression.expression)
    ) {
      const names = node.expression.expression.text
        .split(/[\s,|]+/)
        .filter((element) => SECRET_NAME.test(element));
      if (names.length) add(node, names.join(','));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every source of the library below a folder, as its path from `src`. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    if (item.isDirectory()) {
      return SKIPPED.has(item.name) ? [] : sources(path);
    }
    const name = relative(SRC, path).split(sep).join('/');
    return name.endsWith('.ts') &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.d.ts') &&
      name !== 'lib/Help.ts'
      ? [name]
      : [];
  });
}

describe('what counts as a secret is said in one module', () => {
  test('1: the check finds a list and an expression', () => {
    const made = [
      "const A = new Set(['userName', 'clientSecret']);",
      'const B = /-----BEGIN PRIVATE KEY-----/;',
      'const C = new RegExp(`(password)=`);',
      "const D = 'password token'.split(' ');",
    ].join('\n');

    expect(secretRulesOf('made.ts', made).map((found) => found.line)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  test('2: no source outside the module holds one', () => {
    const files = sources(SRC).filter((name) => !name.startsWith(MODULE));
    expect(files.length).toBeGreaterThan(200);

    const found = files.flatMap((name) =>
      secretRulesOf(name, readFileSync(join(SRC, name), 'utf8'))
        .filter((finding) => !(ALLOWED[name] ?? []).includes(finding.text))
        .map((finding) => `${name}:${finding.line} ${finding.text}`)
    );

    expect(found).toEqual([]);
  });

  test('3: every allowed entry is still there', () => {
    const stale = Object.entries(ALLOWED).flatMap(([name, texts]) => {
      const there = secretRulesOf(
        name,
        readFileSync(join(SRC, name), 'utf8')
      ).map((finding) => finding.text);
      return texts
        .filter((text) => !there.includes(text))
        .map((text) => `${name} ${text}`);
    });

    expect(stale).toEqual([]);
  });
});
