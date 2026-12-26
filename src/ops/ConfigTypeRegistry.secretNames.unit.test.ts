/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.secretNames
 *
 * The names of the variables of secrets are a contract: a person keeps a value for a name. A secret in an entry of a list is
 * named by what tells the entry apart (an audit handler by its name, a mapping property by its target, a header by its name),
 * so that a value never goes to another entry when one is added, removed or moved. Every value is made up.
 */
import { newState } from '../test/utils/FileSetTestKit';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import {
  emailProviderConfigType,
  mergeAuditConfig,
  splitAuditConfig,
} from './IdmConfigOps';
import { splitSingletonWithFindings } from './internal/FileSetEngine';

/** The variables of the file of one object, as the pull writes it, and what it said. */
function pulled(object: object): {
  data: Record<string, unknown>;
  findings: { kind: string; message: string }[];
  variables: string[];
} {
  const { fileSet, findings } = splitSingletonWithFindings({
    id: 'zion',
    object,
    path: 'zion.json',
    type: emailProviderConfigType,
  });
  const content = fileSet.files[0]?.content;
  return {
    data: content === undefined ? undefined : JSON.parse(content),
    findings,
    variables: [...(content ?? '').matchAll(/\$\{([A-Z0-9_]+)\}/g)].map(
      ([, name]) => name
    ),
  };
}

const handler = (name: string, password: string) => ({
  class: 'org.zion.Handler',
  config: { name, password, url: `https://${name}.example.com` },
});

/** The variable of the password of each handler of an audit configuration, by the name of the handler. */
function handlerVariables(names: string[]): Record<string, string> {
  const { files } = splitAuditConfig({
    _id: 'audit',
    eventHandlers: names.map((name) => handler(name, `zion-${name}`)),
  } as never);
  const written = JSON.parse(files[0].content) as {
    eventHandlers: { config: { name: string; password: string } }[];
  };
  return Object.fromEntries(
    written.eventHandlers.map(({ config }) => [config.name, config.password])
  );
}

describe('the variable of a secret in an entry of a list', () => {
  test('is named by the handler, and stays when a handler is removed, added or moved', () => {
    const before = handlerVariables(['jdbc', 'splunk']);

    expect(before).toEqual({
      jdbc: '${AUDIT_EVENTHANDLERS_JDBC_CONFIG_PASSWORD}',
      splunk: '${AUDIT_EVENTHANDLERS_SPLUNK_CONFIG_PASSWORD}',
    });
    expect(handlerVariables(['splunk'])).toEqual({ splunk: before.splunk });
    expect(handlerVariables(['elastic', 'splunk', 'jdbc'])).toMatchObject(
      before
    );
  });

  test('gives each handler its own value on a push, after one was removed on the source', async () => {
    const kept = {
      AUDIT_EVENTHANDLERS_JDBC_CONFIG_PASSWORD: 'prod-jdbc',
      AUDIT_EVENTHANDLERS_SPLUNK_CONFIG_PASSWORD: 'prod-splunk',
    };
    const fileSet = splitAuditConfig({
      _id: 'audit',
      eventHandlers: [handler('splunk', 'dev-splunk')],
    } as never);
    const state = newState();
    for (const [name, value] of Object.entries(kept)) state.setEnv(name, value);

    const merged = await mergeAuditConfig({
      reader: createMemoryFileSetReader(fileSet),
      state,
    });

    expect(merged.idm.audit).toMatchObject({
      eventHandlers: [{ config: { name: 'splunk', password: 'prod-splunk' } }],
    });
  });

  test('is named by the target of a mapping property, also when two targets give the same words', () => {
    const property = (target: string) => ({ target, default: 'zion-canary' });
    const both = pulled({
      properties: [property('password'), property('__PASSWORD__')],
    });
    const moved = pulled({
      properties: [
        { target: 'mail' },
        property('__PASSWORD__'),
        property('password'),
      ],
    });
    const alone = pulled({ properties: [property('__PASSWORD__')] });

    expect(both.variables).toHaveLength(2);
    expect(new Set(both.variables).size).toBe(2);
    expect(moved.variables).toEqual([both.variables[1], both.variables[0]]);
    expect(alone.variables).toEqual([both.variables[1]]);
  });

  test.each(['name', 'key', 'header'])(
    'is named by the header of a pair told by `%s`',
    (member) => {
      const pair = (header: string) => ({
        [member]: header,
        value: 'zion-canary',
      });
      const both = pulled({
        headers: [pair('authorization'), pair('x-api-key')],
      });
      const one = pulled({ headers: [pair('x-api-key')] });

      expect(both.variables).toHaveLength(2);
      expect(one.variables).toEqual([both.variables[1]]);
      expect(both.variables[1]).toContain('X_API_KEY');
    }
  );

  test('is named by what an entry holds when it has no name of its own, and by nothing secret', () => {
    const entry = (host: string, password: string) => ({ host, password });
    const both = pulled({
      list: [
        entry('a.example.com', 'zion-1'),
        entry('b.example.com', 'zion-2'),
      ],
    });
    const second = pulled({ list: [entry('b.example.com', 'zion-2')] });
    // the value of the secret is not a part of the name, so that a new value keeps the variable
    const rotated = pulled({ list: [entry('b.example.com', 'zion-3')] });
    const moved = pulled({ list: [entry('c.example.com', 'zion-2')] });

    expect(both.variables[0]).toMatch(
      /^EMAIL_PROVIDER_LIST_[0-9A-F]{8}_PASSWORD$/
    );
    expect(second.variables).toEqual([both.variables[1]]);
    expect(rotated.variables).toEqual(second.variables);
    expect(moved.variables).not.toEqual(second.variables);
  });

  test.each([
    [
      'the revision and the dates of the last change',
      { _rev: '2', lastModifiedDate: '2026-02-02', createdBy: 'trinity' },
    ],
    [
      'a value that is encrypted again',
      { stored: { $crypto: { type: 'x', value: { data: 'other-cipher' } } } },
    ],
  ])('keeps the variable of an entry when %s change', (_what, changed) => {
    const entry = {
      host: 'a.example.com',
      password: 'zion-1',
      _rev: '1',
      lastModifiedDate: '2026-01-01',
      createdBy: 'neo',
      stored: { $crypto: { type: 'x', value: { data: 'cipher' } } },
    };

    expect(pulled({ list: [{ ...entry, ...changed }] }).variables).toEqual(
      pulled({ list: [entry] }).variables
    );
    // what the entry holds besides is what names it
    expect(
      pulled({ list: [{ ...entry, host: 'b.example.com' }] }).variables
    ).not.toEqual(pulled({ list: [entry] }).variables);
  });

  test('keeps the variable of an entry whose members the tenant answers in another order', () => {
    const forward = {
      host: 'a.example.com',
      port: 1,
      password: 'zion-1',
      tls: { on: true, mode: 'x' },
    };
    const backward = {
      tls: { mode: 'x', on: true },
      password: 'zion-1',
      port: 1,
      host: 'a.example.com',
    };

    expect(pulled({ list: [backward] }).variables).toEqual(
      pulled({ list: [forward] }).variables
    );
  });

  test('is never named by a member that is a secret itself', () => {
    const { variables } = pulled({
      list: [{ key: 'zioncanary', password: 'zion-canary' }],
    });

    expect(variables).toHaveLength(2);
    expect(variables.join()).not.toContain('ZIONCANARY');
  });

  test('gives the object no file when nothing tells two entries apart', () => {
    const { findings, variables, data } = pulled({
      list: [{ password: 'zion-1' }, { password: 'zion-2' }],
    });

    expect(data).toBeUndefined();
    expect(variables).toEqual([]);
    expect(findings).toEqual([
      {
        kind: 'refused',
        id: 'zion',
        message:
          'No file is written for it: the value of list[1].password stands in an entry of a list that nothing tells apart from another, so no variable can say which entry it is for.',
      },
    ]);
  });

  test('tells two entries of one name apart by what else they hold', () => {
    const entry = (url: string) => ({ name: 'zion', url, password: 'zion' });
    const { variables } = pulled({
      list: [entry('https://a.example.com'), entry('https://b.example.com')],
    });
    const second = pulled({ list: [entry('https://b.example.com')] });

    expect(new Set(variables).size).toBe(2);
    // alone, the name tells it apart
    expect(second.variables).toEqual(['EMAIL_PROVIDER_LIST_ZION_PASSWORD']);
  });

  test('of texts is named by where the text stands', () => {
    expect(pulled({ credentials: ['zion-1', 'zion-2'] }).variables).toEqual([
      'EMAIL_PROVIDER_CREDENTIALS_0',
      'EMAIL_PROVIDER_CREDENTIALS_1',
    ]);
  });
});

describe('the variable of a secret of an object of more than one file', () => {
  test('is named after no part that a changed `Object.prototype` holds', () => {
    const object = { list: [{ name: 'zion', password: 'zion-1' }] };
    const before = pulled(object).variables;
    Object.defineProperty(Object.prototype, 'part', {
      configurable: true,
      value: 'trinity',
    });
    try {
      expect(pulled(object).variables).toEqual(before);
    } finally {
      delete (Object.prototype as { part?: string }).part;
    }
  });
});
