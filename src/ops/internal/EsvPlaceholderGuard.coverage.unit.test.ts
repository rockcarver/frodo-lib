/**
 * Run tests
 *
 *        npm run test:only EsvPlaceholderGuard.coverage
 *
 * The library guards the text that it writes with ESV placeholders (`assertEsvPlaceholdersBeforeWrite`) and keeps a list of the
 * ESVs of a tenant (`forgetEsvIndex` clears it). Both are only true if no function that writes the text, or that writes an ESV,
 * is added or changed without them. This test reads the sources and fails for
 *
 * 1. a file that calls or imports a function of the api layer that writes the text of an AM script (`putScript`) or of a custom
 *    node (`putCustomNode`, `createCustomNode`) and is not one of the two files that are allowed to, or a call of one of them in
 *    which the same function does not call `assertEsvPlaceholdersBeforeWrite` before it;
 * 2. a file that calls or imports a function of the api layer that creates, updates or deletes an ESV (`putVariable`,
 *    `deleteVariable`, `putSecret`, `deleteSecret`) and is not one of the files that are allowed to, a call of one of them in
 *    which the same function does not call `forgetEsvIndex`, or a call site that the explicit list of the call sites does not name.
 *
 * It checks that the call is in the function and before the write, not that every path to the write passes it: the tests of the
 * funnels (`ScriptOps.esvPlaceholders`, `NodeOps.esvPlaceholders`, `ConfigOps.esvPlaceholders`) prove the behaviour. The checker is
 * a pure function of a map of file paths to text, so the tests below prove that it reports a gap by giving it files that have one.
 *
 * The routes to a writer that it follows are the import of a writer from the module of the api (by name, under another name, or
 * the whole module), the dynamic `import()` of such a module, and the re-export of one (`export { putScript } from ...`,
 * `export * from ...`), because a re-export lets a file import a writer from a module whose name the walk does not look for. It does
 * not follow a writer that is reached by a raw request, for example `generateAmApi(...).put(.../scripts/...)`, nor an import whose
 * specifier is not a string literal: that is out of scope, and a review of the diff is what stands between such a writer and the tenant.
 * Unit test: it reads the sources, no network, no recordings.
 */
import ts from 'typescript';
import { productionSourceFiles, sourceText } from '../../test/utils/SourceText';

/** the api functions that write the text of a script, and the modules that export them */
const TEXT_WRITERS = ['putScript', 'putCustomNode', 'createCustomNode'];
const TEXT_WRITER_MODULES =
  /(^|\/)api\/(ScriptApi|NodeApi)$|^\.\/(ScriptApi|NodeApi)$/;
/** the api functions that create, update or delete an ESV, and the modules that export them */
const ESV_WRITERS = [
  'putVariable',
  'deleteVariable',
  'putSecret',
  'deleteSecret',
];
const ESV_WRITER_MODULES =
  /(^|\/)api\/cloud\/(VariablesApi|SecretsApi)$|^\.\/(VariablesApi|SecretsApi)$/;

/** the files that may call the writers of the text, and the functions in them that do */
const TEXT_WRITER_SITES = [
  'ops/NodeOps.ts#function importCustomNodes',
  'ops/NodeOps.ts#function updateCustomNode',
  'ops/ScriptOps.ts#function updateScript',
];
/** the files that may call the writers of an ESV, and the functions in them that do (the facade `deleteSecret` is a method) */
const ESV_WRITER_SITES = [
  'ops/cloud/SecretsOps.ts#function createSecret',
  'ops/cloud/SecretsOps.ts#function deleteSecret',
  'ops/cloud/SecretsOps.ts#method deleteSecret',
  'ops/cloud/VariablesOps.ts#function createVariable',
  'ops/cloud/VariablesOps.ts#function deleteVariable',
  'ops/cloud/VariablesOps.ts#function updateVariable',
];

/** the names of the four api modules of the writers: a file that does not hold one of them cannot take a writer from it */
const WRITER_MODULE_NAMES = /ScriptApi|NodeApi|VariablesApi|SecretsApi/;

const isFunctionLike = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node);

/** the name of a call: `f(...)` is `f`, `a.f(...)` is `f` */
function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

/** the label of the named function that holds a node: `function name` or `method name` */
function siteOf(node: ts.Node): string {
  for (let up = node.parent; up; up = up.parent) {
    if (ts.isFunctionDeclaration(up) && up.name) {
      return `function ${up.name.text}`;
    }
    if (ts.isMethodDeclaration(up) && ts.isIdentifier(up.name)) {
      return `method ${up.name.text}`;
    }
  }
  return '<module>';
}

/** the innermost function (an arrow function too) that holds a node */
function innermostFunction(node: ts.Node): ts.Node | undefined {
  for (let up = node.parent; up; up = up.parent) {
    if (isFunctionLike(up)) return up;
  }
  return undefined;
}

/** the calls of a function in a node, with the position where each starts */
function callsIn(root: ts.Node | undefined, name: string): number[] {
  const found: number[] = [];
  if (!root) return found;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && calleeName(node) === name) {
      found.push(node.getStart());
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** what a file takes from the modules of the writers: the names under which it calls them, and whether it takes a whole module */
function importsOf(
  sf: ts.SourceFile,
  modules: RegExp,
  names: string[]
): { local: Map<string, string>; namespaces: string[]; names: string[] } {
  const local = new Map<string, string>();
  const namespaces: string[] = [];
  const imported: string[] = [];
  for (const statement of sf.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !modules.test(statement.moduleSpecifier.text)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      namespaces.push(bindings.name.text);
    } else if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const original = (element.propertyName ?? element.name).text;
        if (names.includes(original)) {
          local.set(element.name.text, original);
          imported.push(original);
        }
      }
    }
  }
  return { local, namespaces, names: imported };
}

/** the calls in a file of the functions that it imports from the modules of the writers, with the site of each */
function writerCalls(
  sf: ts.SourceFile,
  modules: RegExp,
  names: string[]
): { name: string; call: ts.CallExpression; site: string }[] {
  const { local, namespaces } = importsOf(sf, modules, names);
  const found: { name: string; call: ts.CallExpression; site: string }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      let original: string | undefined;
      if (ts.isIdentifier(callee)) original = local.get(callee.text);
      else if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        namespaces.includes(callee.expression.text) &&
        names.includes(callee.name.text)
      ) {
        original = callee.name.text;
      }
      if (original) {
        found.push({ name: original, call: node, site: siteOf(node) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * The routes to a module of the writers that the walk cannot follow to a call: a re-export from it, and a dynamic `import()` of it.
 * Either one is a problem wherever it is, because the function that is then called has no name that the walk looks for. A
 * re-export of types, or of a function of the module that is no writer, is not one.
 * @param {ts.SourceFile} sf the file
 * @returns {string[]} what is wrong, one line each
 */
function routesToWriterModules(sf: ts.SourceFile): string[] {
  const routes: string[] = [];
  const what = (
    specifier: string
  ): { about: string; writers: string[] } | undefined => {
    if (TEXT_WRITER_MODULES.test(specifier)) {
      return { about: 'the text of a script', writers: TEXT_WRITERS };
    }
    if (ESV_WRITER_MODULES.test(specifier)) {
      return { about: 'an ESV', writers: ESV_WRITERS };
    }
    return undefined;
  };
  for (const statement of sf.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      !statement.moduleSpecifier ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const module = what(statement.moduleSpecifier.text);
    if (!module) continue;
    const clause = statement.exportClause;
    // `export { type X } from ...` and a function that is no writer carry nothing that the walk looks for; the whole module does
    const reExportsAWriter =
      !clause ||
      !ts.isNamedExports(clause) ||
      clause.elements.some(
        (element) =>
          !element.isTypeOnly &&
          module.writers.includes((element.propertyName ?? element.name).text)
      );
    if (reExportsAWriter) {
      routes.push(
        `re-exports from a module of the writers of ${module.about} (${statement.moduleSpecifier.text}): a file that imports from this one is not looked at`
      );
    }
  }
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const module = what(node.arguments[0].text);
      if (module) {
        routes.push(
          `dynamically imports a module of the writers of ${module.about} (${node.arguments[0].text}), which the walk does not follow`
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return routes;
}

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

type WriterReport = {
  /** what is wrong, one line each */
  problems: string[];
  /** the call sites of the writers of the text that were found: `file#function name` */
  textSites: string[];
  /** the call sites of the writers of an ESV that were found */
  esvSites: string[];
};

/**
 * Check the files of the library for the writers of the text of a script and the writers of an ESV.
 * @param {Record<string, string>} files the text of each source file, by its path relative to `src`
 * @returns {WriterReport} the problems and the call sites that were found
 */
function findUnguardedWriters(files: Record<string, string>): WriterReport {
  const problems: string[] = [];
  const textSites: string[] = [];
  const esvSites: string[] = [];
  const allowedTextFiles = new Set(
    TEXT_WRITER_SITES.map((s) => s.split('#')[0])
  );
  const allowedEsvFiles = new Set(ESV_WRITER_SITES.map((s) => s.split('#')[0]));

  for (const [file, text] of Object.entries(files)) {
    // a file cannot call what it does not name, or take a module that it does not name: the cheap test first
    if (
      !TEXT_WRITERS.some((name) => text.includes(name)) &&
      !ESV_WRITERS.some((name) => text.includes(name)) &&
      !WRITER_MODULE_NAMES.test(text)
    ) {
      continue;
    }
    const sf = parse(file, text);

    for (const route of routesToWriterModules(sf)) {
      problems.push(`${file}: ${route}`);
    }

    const textImports = importsOf(sf, TEXT_WRITER_MODULES, TEXT_WRITERS);
    if (
      (textImports.names.length > 0 || textImports.namespaces.length > 0) &&
      !allowedTextFiles.has(file)
    ) {
      problems.push(
        `${file}: imports a writer of the text of a script from the api layer, and is not one of ${[...allowedTextFiles].join(', ')}`
      );
    }
    for (const { name, call, site } of writerCalls(
      sf,
      TEXT_WRITER_MODULES,
      TEXT_WRITERS
    )) {
      textSites.push(`${file}#${site}`);
      const guards = callsIn(
        innermostFunction(call),
        'assertEsvPlaceholdersBeforeWrite'
      );
      if (!guards.some((start) => start < call.getStart())) {
        problems.push(
          `${file}: ${site} calls ${name} and does not call assertEsvPlaceholdersBeforeWrite before it, in the same function`
        );
      }
    }

    const esvImports = importsOf(sf, ESV_WRITER_MODULES, ESV_WRITERS);
    if (
      (esvImports.names.length > 0 || esvImports.namespaces.length > 0) &&
      !allowedEsvFiles.has(file)
    ) {
      problems.push(
        `${file}: imports a writer of an ESV from the api layer, and is not one of ${[...allowedEsvFiles].join(', ')}`
      );
    }
    for (const { name, call, site } of writerCalls(
      sf,
      ESV_WRITER_MODULES,
      ESV_WRITERS
    )) {
      esvSites.push(`${file}#${site}`);
      if (callsIn(innermostFunction(call), 'forgetEsvIndex').length === 0) {
        problems.push(
          `${file}: ${site} calls ${name} and does not call forgetEsvIndex, in the same function`
        );
      }
    }
  }

  const unique = (list: string[]) => [...new Set(list)].sort();
  const missing = (found: string[], listed: string[], what: string) => {
    for (const site of unique(found)) {
      if (!listed.includes(site)) {
        problems.push(
          `${site}: calls a writer of ${what} and is not in the list of the call sites`
        );
      }
    }
  };
  missing(textSites, TEXT_WRITER_SITES, 'the text of a script');
  missing(esvSites, ESV_WRITER_SITES, 'an ESV');
  return {
    problems: unique(problems),
    textSites: unique(textSites),
    esvSites: unique(esvSites),
  };
}

// --- the sources of the library --------------------------------------------------------------------------------------------

describe('the writers of the text of a script and of an ESV, in the sources of the library', () => {
  const files = Object.fromEntries(
    productionSourceFiles().map((file) => [file, sourceText(file)])
  );
  const report = findUnguardedWriters(files);

  test('1: no writer of the text of a script is called without the check before it, and none is called from a file that is not listed', () => {
    expect(report.problems).toEqual([]);
  });

  test('2: the call sites of the writers of the text of a script are the three that the list names', () => {
    expect(report.textSites).toEqual([...TEXT_WRITER_SITES].sort());
  });

  test('3: the call sites of the writers of an ESV are the six that the list names, the facade deleteSecret included', () => {
    expect(report.esvSites).toEqual([...ESV_WRITER_SITES].sort());
  });

  test('4: the modules that the walk looks for exist in the sources, so that it cannot find nothing for want of a path', () => {
    for (const file of [
      'api/ScriptApi.ts',
      'api/NodeApi.ts',
      'api/cloud/VariablesApi.ts',
      'api/cloud/SecretsApi.ts',
      'ops/internal/EsvPlaceholderPrecondition.ts',
    ]) {
      expect(Object.keys(files)).toContain(file);
    }
    for (const specifier of [
      '../api/ScriptApi',
      '../api/NodeApi',
      '../../api/cloud/VariablesApi',
      '../../api/cloud/SecretsApi',
    ]) {
      expect(
        TEXT_WRITER_MODULES.test(specifier) ||
          ESV_WRITER_MODULES.test(specifier)
      ).toBe(true);
    }
  });
});

// --- the checker, given files that have a gap ------------------------------------------------------------------------------

/** a file that writes the text of a script with the check, as `ops/ScriptOps.ts` does */
const SCRIPT_OPS = `
import { putScript as _putScript } from '../api/ScriptApi';
import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
export async function updateScript({ scriptId, scriptData, state }) {
  return await updateRemote({
    updateFn: async () => {
      await assertEsvPlaceholdersBeforeWrite({ text: scriptData.script, state });
      return await _putScript({ scriptId, scriptData, state });
    },
  });
}
`;
const NODE_OPS = `
import { createCustomNode, putCustomNode } from '../api/NodeApi';
import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
export async function updateCustomNode({ nodeId, nodeData, state }) {
  await assertEsvPlaceholdersBeforeWrite({ text: nodeData.script, state });
  try {
    return await putCustomNode({ nodeId, nodeData, state });
  } catch (error) { throw error; }
}
export async function importCustomNodes({ importData, state }) {
  for (const id of Object.keys(importData.nodeTypes)) {
    await assertEsvPlaceholdersBeforeWrite({ text: importData.nodeTypes[id].script, state });
    await createCustomNode({ nodeData: importData.nodeTypes[id], state });
  }
}
`;
const VARIABLES_OPS = `
import { deleteVariable as _deleteVariable, putVariable as _putVariable } from '../../api/cloud/VariablesApi';
import { forgetEsvIndex } from '../internal/EsvPlaceholderPrecondition';
export async function createVariable({ variableId, state }) {
  try {
    return await _putVariable({ variableId, state });
  } finally {
    forgetEsvIndex(state);
  }
}
export async function updateVariable({ variableId, state }) {
  return await updateRemote({
    updateFn: async () => {
      try {
        return await _putVariable({ variableId, state });
      } finally {
        forgetEsvIndex(state);
      }
    },
  });
}
export async function deleteVariable({ variableId, state }) {
  try {
    return await _deleteVariable({ variableId, state });
  } finally {
    forgetEsvIndex(state);
  }
}
`;
const SECRETS_OPS = `
import { deleteSecret as _deleteSecret, putSecret as _putSecret } from '../../api/cloud/SecretsApi';
import { forgetEsvIndex } from '../internal/EsvPlaceholderPrecondition';
export default (state) => ({
  async deleteSecret(secretId) {
    try {
      return await _deleteSecret({ secretId, state });
    } finally {
      forgetEsvIndex(state);
    }
  },
});
export async function createSecret({ secretId, state }) {
  try {
    return await _putSecret({ secretId, state });
  } finally {
    forgetEsvIndex(state);
  }
}
export async function deleteSecret({ secretId, state }) {
  try {
    return await _deleteSecret({ secretId, state });
  } finally {
    forgetEsvIndex(state);
  }
}
`;

const CLEAN = {
  'ops/ScriptOps.ts': SCRIPT_OPS,
  'ops/NodeOps.ts': NODE_OPS,
  'ops/cloud/VariablesOps.ts': VARIABLES_OPS,
  'ops/cloud/SecretsOps.ts': SECRETS_OPS,
};

describe('the checker reports a gap', () => {
  test('5: files with no gap give no problem, and the sites that the lists name', () => {
    const report = findUnguardedWriters(CLEAN);
    expect(report.problems).toEqual([]);
    expect(report.textSites).toEqual([...TEXT_WRITER_SITES].sort());
    expect(report.esvSites).toEqual([...ESV_WRITER_SITES].sort());
  });

  test.each([
    [
      'the check is removed from updateScript',
      'ops/ScriptOps.ts',
      SCRIPT_OPS.replace(
        /await assertEsvPlaceholdersBeforeWrite\(\{[^}]*\}\);/,
        ''
      ),
      /updateScript calls putScript and does not call assertEsvPlaceholdersBeforeWrite/,
    ],
    [
      'the check is after the write',
      'ops/ScriptOps.ts',
      SCRIPT_OPS.replace(
        /(await assertEsvPlaceholdersBeforeWrite\(\{[^}]*\}\);)\n(\s*return await _putScript\(\{[^}]*\}\);)/,
        '$2\n$1'
      ),
      /does not call assertEsvPlaceholdersBeforeWrite before it/,
    ],
    [
      'the check is in the function around the write and not in the function that writes',
      'ops/ScriptOps.ts',
      SCRIPT_OPS.replace(
        /(export async function updateScript\(\{ scriptId, scriptData, state \}\) \{)/,
        '$1\n  await assertEsvPlaceholdersBeforeWrite({ text: scriptData.script, state });'
      ).replace(
        /updateFn: async \(\) => \{\n\s*await assertEsvPlaceholdersBeforeWrite\(\{[^}]*\}\);/,
        'updateFn: async () => {'
      ),
      /does not call assertEsvPlaceholdersBeforeWrite before it/,
    ],
    [
      'the check is removed from updateCustomNode',
      'ops/NodeOps.ts',
      NODE_OPS.replace(
        /(export async function updateCustomNode[^\n]*\n)\s*await assertEsvPlaceholdersBeforeWrite\([^\n]*\n/,
        '$1'
      ),
      /updateCustomNode calls putCustomNode and does not call assertEsvPlaceholdersBeforeWrite/,
    ],
    [
      'the check is removed from importCustomNodes',
      'ops/NodeOps.ts',
      NODE_OPS.replace(
        /(for \(const id of[^\n]*\n)\s*await assertEsvPlaceholdersBeforeWrite\([^\n]*\n/,
        '$1'
      ),
      /importCustomNodes calls createCustomNode and does not call assertEsvPlaceholdersBeforeWrite/,
    ],
    [
      'createVariable does not clear the list',
      'ops/cloud/VariablesOps.ts',
      VARIABLES_OPS.replace(
        /(export async function createVariable[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ),
      /createVariable calls putVariable and does not call forgetEsvIndex/,
    ],
    [
      'the update of a variable clears the list outside the function that writes',
      'ops/cloud/VariablesOps.ts',
      VARIABLES_OPS.replace(
        /(updateFn: async \(\) => \{[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ).replace(
        /(export async function updateVariable\(\{ variableId, state \}\) \{)/,
        '$1\n  forgetEsvIndex(state);'
      ),
      /updateVariable calls putVariable and does not call forgetEsvIndex/,
    ],
    [
      'deleteVariable does not clear the list',
      'ops/cloud/VariablesOps.ts',
      VARIABLES_OPS.replace(
        /(export async function deleteVariable[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ),
      /deleteVariable calls deleteVariable and does not call forgetEsvIndex/,
    ],
    [
      'createSecret does not clear the list',
      'ops/cloud/SecretsOps.ts',
      SECRETS_OPS.replace(
        /(export async function createSecret[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ),
      /createSecret calls putSecret and does not call forgetEsvIndex/,
    ],
    [
      'the deleteSecret of the module does not clear the list',
      'ops/cloud/SecretsOps.ts',
      SECRETS_OPS.replace(
        /(export async function deleteSecret[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ),
      /function deleteSecret calls deleteSecret and does not call forgetEsvIndex/,
    ],
    [
      'the deleteSecret of the facade does not clear the list',
      'ops/cloud/SecretsOps.ts',
      SECRETS_OPS.replace(
        /(async deleteSecret\(secretId\) \{[\s\S]*?)forgetEsvIndex\(state\);/,
        '$1'
      ),
      /method deleteSecret calls deleteSecret and does not call forgetEsvIndex/,
    ],
  ])('6: %s', (_label, file, text, problem) => {
    expect(text).not.toBe((CLEAN as Record<string, string>)[file]);
    const { problems } = findUnguardedWriters({ ...CLEAN, [file]: text });
    expect(problems.join('\n')).toMatch(problem);
  });

  test.each([
    [
      'a new file calls putCustomNode with the check',
      `import { putCustomNode } from '../api/NodeApi';
       import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
       export async function f({ nodeData, state }) {
         await assertEsvPlaceholdersBeforeWrite({ text: nodeData.script, state });
         return await putCustomNode({ nodeId: 'a', nodeData, state });
       }`,
      /ops\/NewOps.ts: imports a writer of the text of a script from the api layer, and is not one of/,
    ],
    [
      'a new file imports putScript under another name',
      `import { putScript as save } from '../api/ScriptApi';
       export const f = (x) => save(x);`,
      /ops\/NewOps.ts: imports a writer of the text of a script/,
    ],
    [
      'a new file takes the whole module of the custom nodes',
      `import * as NodeApi from '../api/NodeApi';
       export const f = (x) => NodeApi.createCustomNode(x);`,
      /ops\/NewOps.ts: imports a writer of the text of a script/,
    ],
    [
      'a new file deletes a secret',
      `import { deleteSecret } from '../api/cloud/SecretsApi';
       export const f = (x) => deleteSecret(x);`,
      /ops\/NewOps.ts: imports a writer of an ESV from the api layer, and is not one of/,
    ],
    [
      'a new file puts a variable through the whole module',
      `import * as VariablesApi from '../api/cloud/VariablesApi';
       import { forgetEsvIndex } from './internal/EsvPlaceholderPrecondition';
       export const f = (x) => { VariablesApi.putVariable(x); forgetEsvIndex(x.state); };`,
      /ops\/NewOps.ts: imports a writer of an ESV from the api layer, and is not one of/,
    ],
  ])('7: %s', (_label, text, problem) => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/NewOps.ts': text,
    });
    expect(problems.join('\n')).toMatch(problem);
  });

  test.each([
    [
      'a dynamic import of the module of the scripts, with the name taken from it',
      `export async function f(x) {
         const { putScript } = await import('../api/ScriptApi');
         return await putScript(x);
       }`,
      /ops\/NewOps.ts: dynamically imports a module of the writers of the text of a script \(\.\.\/api\/ScriptApi\)/,
    ],
    [
      'a dynamic import of the module of the custom nodes, used as a namespace',
      `export async function f(x) {
         const api = await import('../api/NodeApi');
         return await api.putCustomNode(x);
       }`,
      /ops\/NewOps.ts: dynamically imports a module of the writers of the text of a script \(\.\.\/api\/NodeApi\)/,
    ],
    [
      'a dynamic import of the module of the secrets, with a template literal',
      'export const f = () => import(`../api/cloud/SecretsApi`);',
      /ops\/NewOps.ts: dynamically imports a module of the writers of an ESV/,
    ],
    [
      'a re-export of a writer of the text of a script',
      `export { putScript } from '../api/ScriptApi';`,
      /ops\/NewOps.ts: re-exports from a module of the writers of the text of a script \(\.\.\/api\/ScriptApi\)/,
    ],
    [
      'a re-export of the whole module of the custom nodes',
      `export * from '../api/NodeApi';`,
      /ops\/NewOps.ts: re-exports from a module of the writers of the text of a script \(\.\.\/api\/NodeApi\)/,
    ],
    [
      'a re-export of a writer of an ESV under another name',
      `export { putVariable as save } from '../api/cloud/VariablesApi';`,
      /ops\/NewOps.ts: re-exports from a module of the writers of an ESV/,
    ],
  ])('7a: %s is reported', (_label, text, problem) => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/NewOps.ts': text,
    });
    expect(problems.join('\n')).toMatch(problem);
  });

  test('7b: a file that imports a writer through a re-export is not reported by itself, the re-export is: the walk stops there', () => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/Reexport.ts': `export { putScript } from '../api/ScriptApi';`,
      'ops/NewOps.ts': `import { putScript } from './Reexport';
       export const f = (x) => putScript(x);`,
    });
    expect(problems).toEqual([
      'ops/Reexport.ts: re-exports from a module of the writers of the text of a script (../api/ScriptApi): a file that imports from this one is not looked at',
    ]);
  });

  test('7c: the imports and re-exports of other modules are not reported', () => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/Other.ts': `export { getScript } from '../api/ScriptApi';
       export * from './ScriptTypeOps';
       export type { ScriptSkeleton } from '../api/ScriptApi';
       export type * from '../api/NodeApi';
       export { type ScriptSkeleton as S } from '../api/ScriptApi';
       export const f = () => import('./ScriptTypeOps');
       export const g = () => import(someVariable);`,
    });
    expect(problems).toEqual([]);
  });

  test('8: a call site that the lists do not name is reported even if it has the check, in a file that is listed', () => {
    const extra = NODE_OPS.replace(
      'export async function importCustomNodes',
      `export async function copyCustomNode({ nodeData, state }) {
  await assertEsvPlaceholdersBeforeWrite({ text: nodeData.script, state });
  return await createCustomNode({ nodeData, state });
}
export async function importCustomNodes`
    );
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/NodeOps.ts': extra,
    });
    expect(problems).toEqual([
      'ops/NodeOps.ts#function copyCustomNode: calls a writer of the text of a script and is not in the list of the call sites',
    ]);
  });

  test('9: a file that names a writer without calling it from the api layer is not reported (a function of the same name that is not the one of the api)', () => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/Other.ts': `export function deleteSecret() {} export const f = () => deleteSecret();`,
    });
    expect(problems).toEqual([]);
  });

  test('9a: a file that takes a function of the same name from an ops module is not reported: only the api modules are the writers', () => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/Other.ts': `import { deleteSecret, putSecret } from './cloud/SecretsOps';
       import { putScript, createCustomNode } from './NodeAndScriptOps';
       export const f = (x) => [deleteSecret(x), putSecret(x), putScript(x), createCustomNode(x)];`,
    });
    expect(problems).toEqual([]);
  });

  test('10: a writer that is called inside a function inside the checked one is checked against the innermost function', () => {
    const { problems } = findUnguardedWriters({
      ...CLEAN,
      'ops/ScriptOps.ts': SCRIPT_OPS.replace(
        'updateFn: async () => {',
        `updateFn: async () => {
      const again = async () => {
        return await _putScript({ scriptId, scriptData, state });
      };
      await again();`
      ),
    });
    expect(problems.join('\n')).toMatch(
      /updateScript calls putScript and does not call assertEsvPlaceholdersBeforeWrite/
    );
  });
});
