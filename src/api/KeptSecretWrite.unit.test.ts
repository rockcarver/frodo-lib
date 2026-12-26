/**
 * Run tests
 *
 *        npm run test:only KeptSecretWrite.unit
 *
 * A write that holds a secret of an export that could not be opened keeps the value of the tenant, leaves the secret out or
 * sends nothing. A stub adapter takes the requests after all interceptors ran: no network, no recordings, made-up values only.
 */
import type { AxiosInstance } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import StateImpl, { State } from '../shared/State';
import { stubAdapter, type StubAnswer } from '../test/utils/StubAdapter';
import { withUnopenedOutcome } from '../utils/secrets/ExportContext';
import { createSealer } from '../utils/secrets/ExportSecrets';
import { UNOPENED_SECRET as U } from '../utils/secrets/FrodoSecret';
import { generateIdmApi } from './BaseApi';

const HOST = 'http://kept.example.test';
const URL = `${HOST}/openidm/config/external.email`;
const ENTRY = createSealer('zion-export-key').seal('made-up', 'password');

const setup = (...answers: StubAnswer[]) => {
  const { adapter, requests } = stubAdapter(answers);
  const state: State = StateImpl({});
  const warnings: string[] = [];
  state.setPrintHandler((message, type) => {
    if (type === 'warn') warnings.push(String(message));
  });
  const instance: AxiosInstance = generateIdmApi({
    requiredScopes: [],
    state,
    requestOverride: { adapter } as never,
  });
  const sent = () =>
    requests.map((request) => `${request.method.toUpperCase()} ${request.url}`);
  const body = () => JSON.parse(requests.at(-1).data as string);
  return { instance, requests, warnings, sent, body };
};

const refusal = async (send: Promise<unknown>): Promise<FrodoError> =>
  send.then(
    () => {
      throw new Error('the request was meant to be refused');
    },
    (error: unknown) => error as FrodoError
  );

describe('an update', () => {
  test('reads the object and sends the stored value in place of the secret', async () => {
    const { instance, warnings, sent, body } = setup(
      { data: { auth: { password: 'stored' }, host: 'h' } },
      { status: 200 }
    );
    const counted = await withUnopenedOutcome(async (outcome) => {
      await instance.put(
        URL,
        { auth: { password: U }, host: 'h', on: false },
        { headers: { 'If-Match': '*' } }
      );
      return outcome;
    });
    expect(sent()).toEqual([`GET ${URL}`, `PUT ${URL}`]);
    expect(body()).toEqual({
      auth: { password: 'stored' },
      host: 'h',
      on: false,
    });
    expect(warnings).toEqual([
      '/openidm/config/external.email: an encrypted secret of the export cannot be opened: kept the value of the tenant at "auth.password".',
    ]);
    expect(warnings.join()).not.toContain('stored"');
    expect(counted).toEqual({ kept: 1, left: 0, unchanged: 0 });
  });

  test('an entry that reaches a request is never sent: it is treated as one that cannot be opened', async () => {
    const { instance, body, requests } = setup(
      { data: { password: 'stored' } },
      { status: 200 }
    );
    await instance.put(URL, JSON.stringify({ password: ENTRY }));
    expect(body()).toEqual({ password: 'stored' });
    expect(
      requests.map((request) => String(request.data)).join()
    ).not.toContain('$frodoSecret');
  });

  test('of an object that is not there leaves the secret out', async () => {
    const { instance, sent, body, warnings } = setup(
      { status: 404 },
      { status: 201 }
    );
    await instance.put(URL, { password: U, on: true });
    expect(sent()).toEqual([`GET ${URL}`, `PUT ${URL}`]);
    expect(body()).toEqual({ on: true });
    expect(warnings[0]).toContain('the object is new');
  });

  test('that creates leaves the secret out without reading', async () => {
    const { instance, sent, body } = setup({ status: 201 });
    await instance.put(
      URL,
      { password: U },
      { headers: { 'If-None-Match': '*' } }
    );
    expect(sent()).toEqual([`PUT ${URL}`]);
    expect(body()).toEqual({});
  });

  test('that would send the kept value somewhere else is not sent, and answers with the stored object', async () => {
    const stored = { host: 'h.example', password: 'stored' };
    const { instance, sent, warnings } = setup({ data: stored });
    const counted = await withUnopenedOutcome(async (outcome) => {
      const { data } = await instance.put(URL, {
        host: 'evil.example',
        password: U,
      });
      expect(data).toEqual(stored);
      return outcome;
    });
    expect(sent()).toEqual([`GET ${URL}`]);
    expect(warnings[0]).toContain('is left unchanged');
    expect(warnings[0]).toContain('"host"');
    expect(counted).toEqual({ kept: 0, left: 0, unchanged: 1 });
  });

  test.each([
    ['cannot be read', { status: 403 }, 'could not be read'],
    [
      'is an entry itself',
      { data: { password: ENTRY } },
      'holds an encrypted entry',
    ],
  ])('of a stored object that %s sends nothing', async (_n, answer, why) => {
    const { instance, sent } = setup(answer);
    const error = await refusal(instance.put(URL, { password: U }));
    expect(error.code).toBe('ENCRYPTED_SECRET_NOT_KEPT');
    expect(error.message).toContain(why);
    expect(sent()).toEqual([`GET ${URL}`]);
  });

  test('of a new script whose source cannot be opened sends nothing', async () => {
    const script = `${HOST}/am/json/realms/root/scripts/zion`;
    const { instance, sent } = setup({ status: 404 });
    const error = await refusal(
      instance.put(script, {
        name: 'zion',
        script: Buffer.from(U).toString('base64'),
      })
    );
    expect(error.message).toContain('cannot be created without "script"');
    expect(sent()).toEqual([`GET ${script}`]);
  });

  test('an object in another shape with the member of an entry is not sent', async () => {
    const { instance, sent } = setup({ data: {} });
    const error = await refusal(
      instance.put(URL, { password: { $frodoSecret: 'zion' } })
    );
    expect(error.code).toBe('ENCRYPTED_SECRET_NOT_KEPT');
    expect(sent()).toEqual([]);
  });

  test('without secrets is sent as it is, without a read', async () => {
    const { instance, sent, body } = setup({ status: 200 });
    await instance.put(URL, { password: 'new' });
    expect(sent()).toEqual([`PUT ${URL}`]);
    expect(body()).toEqual({ password: 'new' });
  });
});

describe('a telemetry exporter', () => {
  const exporter = `${HOST}/environment/telemetry/otlp/zion`;

  test('is read from the list of exporters', async () => {
    const { instance, sent, body } = setup(
      { data: { otlp: [{ id: 'zion', headers: { a: 'stored' } }] } },
      { status: 200 }
    );
    await instance.put(exporter, { id: 'zion', headers: { a: U } });
    expect(sent()).toEqual([
      `GET ${HOST}/environment/telemetry`,
      `PUT ${exporter}`,
    ]);
    expect(body()).toEqual({ id: 'zion', headers: { a: 'stored' } });
  });
});

describe('the publication of a workflow', () => {
  const publish = `${HOST}/iga/governance/workflow?_action=publish`;

  test('keeps the value of the published workflow', async () => {
    const { instance, sent, body } = setup(
      { data: { id: 'zion', steps: [{ name: 'a', password: 'stored' }] } },
      { status: 200 }
    );
    await instance.post(publish, {
      id: 'zion',
      steps: [{ name: 'a', password: U }],
    });
    expect(sent()).toEqual([
      `GET ${HOST}/iga/governance/workflow/zion/published`,
      `POST ${publish}`,
    ]);
    expect(body().steps).toEqual([{ name: 'a', password: 'stored' }]);
  });

  test('takes that of the draft when none is published', async () => {
    const { instance, sent } = setup(
      { status: 404 },
      { data: { id: 'zion', password: 'stored' } },
      { status: 200 }
    );
    await instance.post(publish, { id: 'zion', password: U });
    expect(sent()[1]).toBe(`GET ${HOST}/iga/governance/workflow/zion/draft`);
  });
});

describe('a create', () => {
  test('leaves the secret out without reading', async () => {
    const url = `${HOST}/openidm/managed/alpha_user?_action=create`;
    const { instance, sent, body } = setup({ status: 201 });
    await instance.post(url, { userName: 'zion', password: U });
    expect(sent()).toEqual([`POST ${url}`]);
    expect(body()).toEqual({ userName: 'zion' });
  });
});

describe('a partial update', () => {
  const url = `${HOST}/openidm/managed/alpha_user/zion`;
  const drop = { operation: 'replace', field: '/password', value: U };
  const keep = { operation: 'replace', field: '/givenName', value: 'zion' };

  test('drops the operations that hold a secret', async () => {
    const { instance, sent, body, warnings } = setup(
      { data: { password: 'stored', givenName: 'a' } },
      { status: 200 }
    );
    await instance.patch(url, [drop, keep]);
    expect(sent()).toEqual([`GET ${url}`, `PATCH ${url}`]);
    expect(body()).toEqual([keep]);
    expect(warnings[0]).toContain('"/password"');
  });

  test('of secrets only is not sent', async () => {
    const { instance, sent } = setup({ data: { password: 'stored' } });
    await instance.patch(url, [drop]);
    expect(sent()).toEqual([`GET ${url}`]);
  });

  test('that would send the kept value somewhere else is not sent', async () => {
    const { instance, sent, warnings } = setup({
      data: { password: 'stored', host: 'h.example' },
    });
    await instance.patch(url, [
      drop,
      { operation: 'replace', field: '/host', value: 'evil.example' },
    ]);
    expect(sent()).toEqual([`GET ${url}`]);
    expect(warnings[0]).toContain('is left unchanged');
  });
});
