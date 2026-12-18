/**
 * Run tests
 *
 *        npm run test:only WriteTypes.unit
 *
 * The types of applying and reverting a security mitigation, and what the
 * package root exports of them. A test run does not report a type error of a
 * test file, so this reads the source: the words of the two status types, the
 * members of the shared types, and the export declarations of the package
 * entry. Types carry no code, so nothing else can be run.
 */
import ts from 'typescript';
import {
  exportsFrom,
  parsedSource,
  typeAlias,
} from '../../test/utils/SourceText';

/** The string literals of a union type alias, sorted. */
const words = (file: string, name: string): string[] => {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal))
      found.push(node.literal.text);
    ts.forEachChild(node, visit);
  };
  visit(typeAlias(file, name).type);
  return found.sort();
};

/** The names of the members of an interface, in order of declaration. */
const members = (file: string, name: string): string[] => {
  const found = parsedSource(file).statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name
  );
  if (!found) throw new Error(`no interface ${name} in ${file}`);
  return found.members.map((member) => (member.name as ts.Identifier).text);
};

/** The interface of a file, or a failure that names it. */
const interfaceOf = (file: string, name: string): ts.InterfaceDeclaration => {
  const found = parsedSource(file).statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name
  );
  if (!found) throw new Error(`no interface ${name} in ${file}`);
  return found;
};

/** Whether a member of an interface may be left out (`name?: ...`). */
const isOptional = (file: string, name: string, member: string): boolean => {
  const found = interfaceOf(file, name).members.find(
    (item) => (item.name as ts.Identifier).text === member
  );
  if (!found) throw new Error(`no member ${member} in ${name}`);
  return found.questionToken !== undefined;
};

/** A parameter of a function of a file, as the source declares it. */
const parameterOf = (
  file: string,
  functionName: string,
  parameter: string
): ts.ParameterDeclaration => {
  const found = parsedSource(file).statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === functionName
  );
  if (!found) throw new Error(`no function ${functionName} in ${file}`);
  const named = found.parameters.find(
    (item) => ts.isIdentifier(item.name) && item.name.text === parameter
  );
  if (!named) throw new Error(`no parameter ${parameter} in ${functionName}`);
  return named;
};

describe('the words of the status types', () => {
  it('has the ten words of the result of a write', () => {
    expect(
      words('ops/security/SecurityTypes.ts', 'SecurityWriteResultStatus')
    ).toEqual(
      [
        'applied',
        'changed',
        'failed',
        'gone',
        'manual',
        'refused',
        'reverted',
        'skipped',
        'unexpected',
        'unreadable',
      ].sort()
    );
  });

  it('keeps the words of the plan that the result reuses', () => {
    const result = words(
      'ops/security/SecurityTypes.ts',
      'SecurityWriteResultStatus'
    );
    for (const word of words(
      'ops/security/SecurityTypes.ts',
      'SecurityWritePlanStatus'
    ).filter((plan) => plan !== 'ready'))
      expect(result).toContain(word);
  });

  it('has the five words of a journal entry', () => {
    expect(
      words('ops/security/Journal.ts', 'SecurityJournalEntryStatus')
    ).toEqual(['applied', 'failed', 'pending', 'reverted', 'unexpected']);
  });
});

describe('the members of the shared types', () => {
  it('gives the approval a finding id and a digest, and nothing else', () => {
    expect(
      members('ops/security/SecurityTypes.ts', 'SecurityWriteApproval')
    ).toEqual(['findingId', 'writesDigest']);
  });

  it('gives the plan the digest, as one member after the reason', () => {
    expect(
      members('ops/security/SecurityTypes.ts', 'SecurityWritePlan').slice(-2)
    ).toEqual(['reason', 'writesDigest']);
  });

  it('gives a result the finding, the status and what explains it, with the levels of a finding that has none at the level asked for, and no value', () => {
    expect(
      members('ops/security/SecurityOps.ts', 'SecurityWriteResult')
    ).toEqual([
      'findingId',
      'status',
      'reason',
      'levels',
      'entry',
      'differences',
    ]);
  });

  it('gives a journal its schema and its entries, and an entry what the maintainers settled', () => {
    expect(members('ops/security/Journal.ts', 'SecurityJournal')).toEqual([
      'schema',
      'entries',
    ]);
    expect(members('ops/security/Journal.ts', 'SecurityJournalEntry')).toEqual([
      'id',
      'run',
      'findingId',
      'realm',
      'check',
      'subject',
      'status',
      'timestamp',
      'credential',
      'versions',
      'changes',
      'reversible',
      'revertedTimestamp',
      'revertedCredential',
    ]);
    expect(members('ops/security/Journal.ts', 'SecurityJournalChange')).toEqual(
      ['path', 'from', 'to']
    );
  });

  it('gives applying the approvals, the journal and the hook, and reverting the journal, the selection, the realm and the hook', () => {
    expect(
      members('ops/security/SecurityOps.ts', 'ApplySecurityMitigationOptions')
    ).toEqual(['approvals', 'journal', 'saveJournal']);
    expect(
      members('ops/security/SecurityOps.ts', 'RevertSecurityMitigationOptions')
    ).toEqual(['journal', 'run', 'findingIds', 'realm', 'saveJournal']);
  });

  it.each([
    'ApplySecurityMitigationOptions',
    'RevertSecurityMitigationOptions',
  ])('does not let %s leave out the hook that saves the journal', (name) => {
    expect(isOptional('ops/security/SecurityOps.ts', name, 'saveJournal')).toBe(
      false
    );
  });

  it.each([
    ['securityJournalRevertProblem', 'origin'],
    ['findRevertibleSecurityJournalEntries', 'originOf'],
  ])(
    'does not let %s leave out %s, or give it a value of its own',
    (name, parameter) => {
      const found = parameterOf('ops/security/Journal.ts', name, parameter);
      expect(found.questionToken).toBeUndefined();
      expect(found.initializer).toBeUndefined();
      expect(found.dotDotDotToken).toBeUndefined();
    }
  );

  it('does not let the builder of an entry leave out the origin of the check', () => {
    expect(
      isOptional(
        'ops/security/Journal.ts',
        'BuildSecurityJournalEntryOptions',
        'origin'
      )
    ).toBe(false);
  });

  it('leaves out only members that may be left out', () => {
    const optional = (file: string, name: string): string[] =>
      interfaceOf(file, name)
        .members.filter((member) => member.questionToken !== undefined)
        .map((member) => (member.name as ts.Identifier).text);
    expect(
      optional('ops/security/SecurityOps.ts', 'ApplySecurityMitigationOptions')
    ).toEqual(['approvals', 'journal']);
    expect(
      optional('ops/security/SecurityOps.ts', 'RevertSecurityMitigationOptions')
    ).toEqual(['run', 'findingIds', 'realm']);
  });

  it.each([
    ['ops/security/SecurityOps.ts', 'ApplySecurityMitigationOptions'],
    ['ops/security/SecurityOps.ts', 'RevertSecurityMitigationOptions'],
    ['ops/security/SecurityOps.ts', 'SecurityWriteResult'],
    ['ops/security/SecurityTypes.ts', 'SecurityWriteApproval'],
    ['ops/security/Journal.ts', 'SecurityJournal'],
    ['ops/security/Journal.ts', 'SecurityJournalEntry'],
    ['ops/security/Journal.ts', 'SecurityJournalChange'],
  ])('describes every member of %s %s in TSDoc', (file, name) => {
    const bare = interfaceOf(file, name)
      .members.filter(
        (member) => ((member as { jsDoc?: unknown[] }).jsDoc ?? []).length === 0
      )
      .map((member) => (member.name as ts.Identifier).text);
    expect(bare).toEqual([]);
  });

  it('does not let applying take the source reader of a plan', () => {
    const found = parsedSource('ops/security/SecurityOps.ts').statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) &&
        statement.name.text === 'ApplySecurityMitigationOptions'
    );
    const base = found?.heritageClauses?.[0].types[0];
    expect(base?.expression.getText()).toBe('Omit');
    expect(base?.typeArguments?.map((argument) => argument.getText())).toEqual([
      'PlanSecurityMitigationOptions',
      "'readSource'",
    ]);
  });
});

describe('what the package root exports', () => {
  it('exports the types of the journal, and no value', () => {
    expect(exportsFrom('index.ts', './ops/security/Journal')).toEqual({
      types: [
        'SecurityJournal',
        'SecurityJournalChange',
        'SecurityJournalEntry',
        'SecurityJournalEntryStatus',
      ],
      values: [],
    });
  });

  it('exports the options and the result of applying and reverting from the facade module, and no value', () => {
    expect(exportsFrom('index.ts', './ops/security/SecurityOps')).toEqual({
      types: [
        'ApplySecurityMitigationOptions',
        'PlanSecurityMitigationOptions',
        'RevertSecurityMitigationOptions',
        'ScanSecurityOptions',
        'SecurityWriteResult',
      ],
      values: [],
    });
  });

  it('exports the approval and the result words with the other security types', () => {
    const { types, values } = exportsFrom(
      'index.ts',
      './ops/security/SecurityTypes'
    );
    expect(values).toEqual([]);
    expect(types).toEqual(
      expect.arrayContaining([
        'SecurityWriteApproval',
        'SecurityWritePlan',
        'SecurityWritePlanStatus',
        'SecurityWriteResultStatus',
      ])
    );
  });

  it.each([
    './ops/security/Environment',
    './ops/security/ReadBack',
    './ops/security/Writers',
    './ops/security/Writers/index',
    './ops/security/WriteApproval',
  ])('exports nothing of %s: it is internal', (module) => {
    expect(exportsFrom('index.ts', module)).toEqual({ types: [], values: [] });
  });
});
