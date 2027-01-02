/**
 * Run tests
 *
 *        npm run test:only SecretRulesGuard
 *
 * What counts as a secret is said in one module, `src/utils/secrets`. This test reads every source of the library and fails on
 * a rule for secrets outside that module: a second rule is one that is not corrected when the first one is.
 *
 * It is a tripwire for the ordinary ways to write such a rule, not a proof. It reads: a list of names (also one text that is
 * split, or that joins names with `|`), a map whose values are all literals, a regular expression (also one built from a text
 * that the same file declares), a comparison with a name (`===`, `case`) and a name given to `includes`, `startsWith`,
 * `endsWith`, `has` or `indexOf`. A name counts when it is, or ends in, one of the words of {@link SECRET_NAME}.
 *
 * It cannot see: a name that is put together while the code runs, one that comes from a file, from the state or from a constant
 * of another file, a name that holds none of those words (`sig`, `otp`), `in`, `hasOwn` and the read of a property, a map
 * whose values are not literals, and anything in `src/test`, `src/ext` and the test files.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The folder `src`. */
const SRC = fileURLToPath(new URL('../..', import.meta.url));

/** The module that holds the rules. */
const MODULE = 'utils/secrets/';

/** Whether a folder, as its path from `src`, holds no rule of the library: the tests with their data, and vendored code. */
const isSkipped = (folder: string) => folder === 'test' || folder === 'ext';

/** A word that an expression for a secret holds. */
const SECRET_WORD =
  /passw(?:or)?d|passwd|secret|passphrase|credential|token|api_?key|private[-_ ]?key|PRIVATE KEY|eyJ|AAJTSQ|bearer|cookie/i;

/** A text that is the name of a secret: the whole text is one word that is, or ends in, such a name. */
const SECRET_NAME =
  /^[\w.$-]*?(?:password|passwd|secret|passphrase|credentials?|token|api_?-?key|private_?-?key|secret_?-?key|shared_?-?key|access_?-?key|authorization|cookie|csrf|authid|assertion|jwk|jwks|jwkset)$/i;

/** The name of a setting of the request client, which holds no secret. */
const NO_SECRET_NAME = 'withCredentials';

const isSecretName = (text: string) =>
  text !== NO_SECRET_NAME && SECRET_NAME.test(text);

/**
 * What a source outside the module may say although it holds such a name, by the file it stands in, with how often: none of it
 * decides whether a value is a secret.
 */
const ALLOWED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // whether a request already carries a credential
  'api/BaseApi.ts': { Authorization: 1, Cookie: 1 },
  // values of parameters, names of methods, of domains, of sign-ins, of paging members, of reasons and of error codes
  'mcp/CapabilityMetadata.ts': {
    'opaque-cookie-token': 2,
    requiredCredential: 1,
  },
  'mcp/CapabilityRegistry.ts': { createInstanceWithAccessToken: 1 },
  'mcp/ProfileRegistry.ts': { 'cloud.secret': 1 },
  'mcp/ToolRuntime.ts': {
    'bearer-token': 2,
    nextPageToken: 1,
    pageToken: 2,
    pageCookie: 1,
  },
  'ops/AccessProfileOps.ts': {
    'external-token': 1,
    'no-pingfederate-token': 1,
  },
  'ops/FrodoError.ts': { LOGIN_NO_STORED_PASSWORD: 1 },
  // the grant type, the response type, and the properties that an authentication type of a remote proxy needs
  'ops/AdminOps.ts': { client_credentials: 1 },
  'ops/RemoteProxyOps.ts': {
    client_credentials: 1,
    token: 1,
    password: 1,
    clientSecret: 1,
  },
  // the name of a folder of a file set, and the members of an entry of the journal
  'ops/internal/FileSetEngine.ts': { authorization: 1 },
  'ops/security/Journal.ts': { 'credential,revertedCredential': 1 },
  // the name of a source of a security scan, and forms of the labels of secret mappings, which say what a key
  // is used for and never whether a value is a secret
  'ops/security/Components.ts': { 'oauth2-jwks': 1 },
  'ops/security/Evaluate.ts': { 'oauth2-jwks': 1 },
  'ops/security/Find.ts': { 'oauth2-jwks': 1 },
  'ops/security/Sources/index.ts': { 'oauth2-jwks': 1 },
  // the grant type of a client: which clients the source says more about
  'ops/security/Sources/OAuth2Clients.ts': { password: 1 },
  'ops/security/Sources/SecretLabels.ts': {
    '/^am\\.authentication\\.nodes\\.persistentcookie\\..+\\.signing$/': 1,
    '/^am\\.applications\\.oauth2\\.client\\..+\\.id\\.token\\.enc\\.public\\.key$/': 1,
    '/\\.(?:secret|clientsecret|password|credential|secretapikey|mobileapikey|client\\.key)$/': 1,
  },
  // the attributes of a CIMD profile, the grant types, and the attributes that the server refuses
  'ops/OAuth2ClientOps.ts': { userpassword: 1 },
  'utils/CIMDProfileValidationUtils.ts': {
    jwks: 1,
    'client_credentials,refresh_token': 1,
    'client_secret,userpassword': 1,
  },
};

type Finding = { line: number; text: string };

/** Whether a value is written in the source itself. */
const isLiteral = (node: ts.Node) =>
  ts.isStringLiteralLike(node) ||
  ts.isNumericLiteral(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword;

/** The texts that a file declares as constants, by their names. */
function textsOf(source: ts.SourceFile): Map<string, string> {
  const texts = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isStringLiteralLike(node.initializer) ||
        ts.isTemplateExpression(node.initializer))
    ) {
      texts.set(node.name.getText(), node.initializer.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

/** The names of a text that lists them with `|`, or, for one that is split, with blanks or commas. */
const namesOf = (text: string, between: RegExp) =>
  text
    .split(between)
    .map((part) => part.trim())
    .filter(isSecretName);

/** The rules for secrets of one source. */
function secretRulesOf(name: string, text: string): Finding[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const texts = textsOf(source);
  const found: Finding[] = [];
  const add = (node: ts.Node, written: string) =>
    found.push({
      line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      text: written.replace(/\s+/g, ' '),
    });
  /** A name that stands where a text is compared with it. */
  const compared = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && isSecretName(node.text)) {
      add(node, node.text);
    }
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isRegularExpressionLiteral(node) &&
      SECRET_WORD.test(node.text.replace(/\\[bsdw]/g, ' '))
    ) {
      add(node, node.text);
    }
    if (
      (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
      node.expression.getText() === 'RegExp'
    ) {
      // with the texts of the constants that it is made of
      const written = node.getText();
      const made = written.replace(
        /[A-Za-z_$][\w$]*/g,
        (word) => texts.get(word) ?? word
      );
      if (SECRET_WORD.test(made)) add(node, written);
    }
    if (ts.isArrayLiteralExpression(node)) {
      const names = node.elements
        .filter(ts.isStringLiteralLike)
        .map((element) => element.text)
        .filter(isSecretName);
      if (names.length) add(node, names.join(','));
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const method = node.expression.name.text;
      const target = node.expression.expression;
      if (method === 'split' && ts.isStringLiteralLike(target)) {
        const names = namesOf(target.text, /[\s,|]+/);
        if (names.length) add(node, names.join(','));
      }
      if (
        [
          'includes',
          'startsWith',
          'endsWith',
          'has',
          'indexOf',
          'lastIndexOf',
        ].includes(method)
      ) {
        node.arguments.forEach(compared);
      }
    }
    // names that one text joins with `|`, for an expression that is built from it
    if (ts.isStringLiteralLike(node) && node.text.includes('|')) {
      const names = namesOf(node.text, /\|/);
      if (names.length) add(node, names.join(','));
    }
    if (
      ts.isBinaryExpression(node) &&
      ['===', '!==', '==', '!='].includes(node.operatorToken.getText())
    ) {
      compared(node.left);
      compared(node.right);
    }
    if (ts.isCaseClause(node)) compared(node.expression);
    // a map that is written out: every value a literal, and a secret among its names
    if (
      ts.isObjectLiteralExpression(node) &&
      node.properties.every(
        (property) =>
          ts.isPropertyAssignment(property) && isLiteral(property.initializer)
      )
    ) {
      const names = node.properties
        .map((property) => property.name.getText().replace(/['"]/g, ''))
        .filter(isSecretName);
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
    const name = relative(SRC, path).split(sep).join('/');
    if (item.isDirectory()) {
      return isSkipped(name) ? [] : sources(path);
    }
    return name.endsWith('.ts') &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.d.ts') &&
      name !== 'lib/Help.ts'
      ? [name]
      : [];
  });
}

/** The findings of a file beyond what it is allowed to say, and what is allowed and no longer there. */
function judge(
  name: string,
  findings: Finding[]
): { unexpected: string[]; stale: string[] } {
  const left = new Map(Object.entries(ALLOWED[name] ?? {}));
  const unexpected: string[] = [];
  for (const { line, text } of findings) {
    const count = left.get(text) ?? 0;
    if (count > 0) left.set(text, count - 1);
    else unexpected.push(`${name}:${line} ${text}`);
  }
  const stale = [...left]
    .filter(([, count]) => count > 0)
    .map(([text, count]) => `${name} ${text} (${count} more than there are)`);
  return { unexpected, stale };
}

const judged = () =>
  sources(SRC)
    .filter((name) => !name.startsWith(MODULE))
    .map((name) =>
      judge(name, secretRulesOf(name, readFileSync(join(SRC, name), 'utf8')))
    );

describe('what counts as a secret is said in one module', () => {
  test.each([
    ['a list', "new Set(['userName', 'clientSecret']);"],
    ['an expression', 'const B = /-----BEGIN PRIVATE KEY-----/;'],
    ['a built expression', 'new RegExp(`(password)=`);'],
    ['a split text', "'password token'.split(' ');"],
    ['a text of names', "const WORDS = 'password|token';"],
    [
      'an expression of a constant',
      "const W = 'cred' + 'x'; const V = 'secret'; new RegExp(V);",
    ],
    ['a comparison', "n === 'clientSecret' || n === 'apiKey';"],
    ['a negated comparison', "if (n !== 'password') n = '';"],
    ['a switch', "switch (n) { case 'password': case 'clientSecret': break; }"],
    ['a map', '({ clientSecret: true, apiKey: true });'],
    ['a map of placeholders', "({ 'x-api-key': '<api key>' });"],
    ['a part of a name', "n.includes('secret');"],
    ['an ending', "n.endsWith('password');"],
  ])('1: the check finds %s', (_what, source) => {
    expect(secretRulesOf('made.ts', source)).not.toEqual([]);
  });

  test('2: a folder called test is read unless it is the folder of the tests', () => {
    expect([isSkipped('test'), isSkipped('ext')]).toEqual([true, true]);
    expect([isSkipped('ops/test'), isSkipped('utils/ext')]).toEqual([
      false,
      false,
    ]);
    expect(sources(SRC).length).toBeGreaterThan(200);
  });

  test('3: no source outside the module holds one', () => {
    expect(judged().flatMap((file) => file.unexpected)).toEqual([]);
  });

  test('4: every allowed entry is still there, as often as it says', () => {
    expect(judged().flatMap((file) => file.stale)).toEqual([]);
  });
});
