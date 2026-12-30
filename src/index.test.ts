import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as root from './index';
import type {
  McpCapabilityDescriptor,
  RequestPathRefusedError,
  TerminalContrastFilter,
} from './index';
import { exportsFrom } from './test/utils/SourceText';

const POLICY_FILE = 'CONTRIBUTE.md';

describe('package root exports', () => {
  test('exports only the supported runtime values', () => {
    const actual = Object.keys(root).sort();
    const expected = ['FrodoError', 'frodo', 'state'];
    if (actual.join(',') !== expected.join(',')) {
      throw new Error(
        `Unexpected package root runtime exports: ${actual.join(', ')}. New capabilities belong on the facade (frodo.<domain>...), not at the package root. See ${POLICY_FILE}.`
      );
    }
  });

  test('references an existing policy file from the guard message', () => {
    const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
    const policyFilePath = resolve(repositoryRoot, POLICY_FILE);
    if (!existsSync(policyFilePath)) {
      throw new Error(
        `The package root export guard text points at a missing file: ${POLICY_FILE}.`
      );
    }
  });

  test('exports the types of the reference lookups, among them the answer for a list of ids', () => {
    // A type leaves no runtime export: read the export declarations of the
    // source of the package entry, and find where each type is declared.
    const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
    const entry = resolve(repositoryRoot, 'src/index.ts');
    const exported = new Map<string, string>();
    const parsed = ts.createSourceFile(
      entry,
      readFileSync(entry, 'utf8'),
      ts.ScriptTarget.Latest
    );
    for (const statement of parsed.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.isTypeOnly &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        for (const specifier of statement.exportClause.elements) {
          exported.set(specifier.name.text, statement.moduleSpecifier.text);
        }
      }
    }
    for (const name of [
      'ObjectReference',
      'ReferenceDependency',
      'ReferenceLookupResult',
      'ConnectorReference',
      'ConnectorServerReference',
      'MappingReference',
      'PushOutcome',
      'PullResult',
      'PullFinding',
    ]) {
      const from = exported.get(name);
      expect(from).toBeDefined();
      // the module that the entry names declares the type under that name
      const declaring = resolve(repositoryRoot, 'src', `${from}.ts`);
      expect(readFileSync(declaring, 'utf8')).toMatch(
        new RegExp(`export type ${name}\\b`)
      );
    }
  });

  test('exports the error of a refused request as a type only, and a caller can read its rule', () => {
    // a class that is exported as a type leaves no runtime export (the first test of this file): a caller tests the code of the
    // error, and reads `rule` and `row` through the type
    expect(exportsFrom('index.ts', './api/RequestPathRefusal')).toEqual({
      types: ['RequestPathRefusedError'],
      values: [],
    });
    const refusal = (): RequestPathRefusedError | undefined => undefined;
    expect(refusal()?.rule).toBeUndefined();
    expect(refusal()?.row).toBeUndefined();
  });

  test('exports from the shared types of the ops only the types that are meant to be public', () => {
    // the descriptor of a configuration type and the types of its pull and push are for the library, not for its callers, except
    // what a pull gives back (`PullResult` and its `PullFinding`, and the `PullPage` of a pull that gives pages), which the caller
    // of a pull has to name to read the findings, and
    // the selections (`ObjectSelector`, and `ServiceObjectsSelection` with its `ServiceObjectSearch`) that a pull and a push take,
    // which the caller has to name to build one: a new type at the package root is a decision, and this list is where it is taken
    expect(exportsFrom('index.ts', './ops/OpsTypes')).toEqual({
      types: [
        'ExportMetaData',
        'ObjectReference',
        'ObjectSelector',
        'PullFinding',
        'PullPage',
        'PullResult',
        'PushOutcome',
        'ReferenceDependency',
        'ServiceObjectSearch',
        'ServiceObjectsSelection',
      ],
      values: [],
    });
  });

  test('exports the types that name the entries and the levels of a security mitigation, as types only', () => {
    // the element type of `SecurityCheck.mitigation` and of `SecurityWritePlan.levels`: a caller has to name them to read either
    const { types, values } = exportsFrom(
      'index.ts',
      './ops/security/SecurityTypes'
    );
    expect(types).toEqual(
      expect.arrayContaining([
        'SecurityMitigation',
        'SecurityMitigationEntry',
        'SecurityMitigationLevel',
        'SecurityMitigationPlan',
      ])
    );
    expect(values).toEqual([]);
  });

  test('preserves type-only exports', () => {
    const types: [
      TerminalContrastFilter | undefined,
      McpCapabilityDescriptor | undefined,
    ] = [undefined, undefined];
    expect(types).toEqual([undefined, undefined]);
  });
});
