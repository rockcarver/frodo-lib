/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/PingOneSeam.unit.test.ts
 *
 * Enforces the seam of `DECISIONS.md` #1 (`_scratch/briefs/p1264/PINGONE/`):
 * PingOne modules import no AM, IDM or cloud ops/api code, and no AM-side
 * module imports PingOne internals. This is what keeps a later move of
 * `src/api/pingone/` into its own package cheap.
 *
 * Modeled on `utils/secrets/SecretRulesGuard.unit.test.ts` (a source-reading
 * guard test using the TypeScript compiler API), simplified to read import
 * specifiers rather than secret-looking literals. It is a tripwire for an
 * ordinary `import`/`export ... from`/dynamic `import()`, not a proof: a
 * module specifier built at runtime (from a variable, not a string literal)
 * is invisible to it, as `SecretRulesGuard` says of its own equivalent gaps.
 * Test files (`*.test.ts`, including this one) are not checked: the seam is
 * a production-code boundary, and a test's own fakes and assertions
 * legitimately reach into whatever they are testing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** The folder `src`. */
const SRC = fileURLToPath(new URL('../..', import.meta.url));

/** The folders that hold PingOne's own code, as their path from `src`. */
const PINGONE_PREFIXES = ['api/pingone/', 'ops/pingone/'];

/**
 * What a PingOne module may import from outside its own folder: core
 * infrastructure that every part of the library already shares, never
 * anything AM/IDM or cloud-specific. `FrodoError` and the user agent string
 * are the library's one error type and one version string, used by every
 * deployment type already; `PollyUtils`/`FrodoNodeHttpAdapter` are this
 * project's actual record/replay mechanism (Polly.js), which this spike's
 * own recorded tests reuse rather than inventing a second one (see
 * `PingOneClient.ts`'s remarks).
 */
const PINGONE_ALLOWED_OUTSIDE_IMPORTS: ReadonlySet<string> = new Set([
  'ops/FrodoError',
  'shared/Version',
  'utils/PollyUtils',
  'utils/FrodoNodeHttpAdapter',
]);

/** Whether a source, by its path from `src`, is PingOne's own. */
function isPingOneFile(name: string): boolean {
  return PINGONE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** Every `.ts` source below a folder, as its path from `src`; skips `test` and `ext` like `SecretRulesGuard` does, and every `.d.ts`. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    const name = relative(SRC, path).split(sep).join('/');
    if (item.isDirectory()) {
      return name === 'test' || name === 'ext' ? [] : sources(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.d.ts') ? [name] : [];
  });
}

/** The module specifiers a source names: every static import, re-export, and dynamic `import()`. */
function moduleSpecifiersOf(text: string): string[] {
  const source = ts.createSourceFile(
    'f.ts',
    text,
    ts.ScriptTarget.Latest,
    true
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push((node.arguments[0] as ts.StringLiteralLike).text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

/** The src-relative path a specifier resolves to, with no extension; `undefined` for a package (anything not starting with `.`). */
function resolve(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  return join(dirname(fromFile), specifier)
    .split(sep)
    .join('/')
    .replace(/\.(ts|tsx|js|mjs|cjs)$/, '');
}

const allSources = () =>
  sources(SRC).filter((name) => !name.endsWith('.test.ts'));

describe('the PingOne seam (DECISIONS.md #1)', () => {
  test('1: this spike has PingOne source files to check', () => {
    expect(allSources().filter(isPingOneFile).length).toBeGreaterThan(0);
  });

  test('2: a PingOne module imports no AM, IDM or cloud ops/api code', () => {
    const violations: string[] = [];
    for (const file of allSources().filter(isPingOneFile)) {
      for (const specifier of moduleSpecifiersOf(
        readFileSync(join(SRC, file), 'utf8')
      )) {
        const resolved = resolve(file, specifier);
        if (resolved === undefined) continue; // a package, not a source of this library
        if (isPingOneFile(resolved)) continue; // its own folder
        if (PINGONE_ALLOWED_OUTSIDE_IMPORTS.has(resolved)) continue;
        violations.push(`${file} imports '${resolved}'`);
      }
    }
    expect(violations).toEqual([]);
  });

  test('3: no AM-side module imports PingOne internals', () => {
    const violations: string[] = [];
    for (const file of allSources().filter((name) => !isPingOneFile(name))) {
      for (const specifier of moduleSpecifiersOf(
        readFileSync(join(SRC, file), 'utf8')
      )) {
        const resolved = resolve(file, specifier);
        if (resolved !== undefined && isPingOneFile(resolved)) {
          violations.push(`${file} imports '${resolved}'`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test('4: every allowed outside import is still used by PingOne code', () => {
    const used = new Set<string>();
    for (const file of allSources().filter(isPingOneFile)) {
      for (const specifier of moduleSpecifiersOf(
        readFileSync(join(SRC, file), 'utf8')
      )) {
        const resolved = resolve(file, specifier);
        if (resolved !== undefined) used.add(resolved);
      }
    }
    const stale = [...PINGONE_ALLOWED_OUTSIDE_IMPORTS].filter(
      (allowed) => !used.has(allowed)
    );
    expect(stale).toEqual([]);
  });
});
