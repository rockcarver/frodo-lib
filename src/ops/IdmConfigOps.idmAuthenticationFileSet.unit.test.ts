/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.idmAuthenticationFileSet
 *
 * What is true of the IDM authentication configuration (the config entity `authentication`) as a file set, and of nothing
 * else. What every type of its shape has to do (the golden folder, the bytes against the command line, the refusals of the
 * merge, the requests, the outcomes, a file that names another id, the round trip of the texts that hold `${`) is in the
 * shared suite, `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The write of this type is the update (`updateConfigEntity`), as the command line always wrote it, and not the import that
 *   the other config entities use: one PUT with no query and no wait, the entity as the file holds it. The two differ in two
 *   ways that these tests pin: the import wraps a failure once more (`Error importing config entity`), and the import skips a
 *   protected entity (never this one). Neither fills what was read: an escaped `${NAME}` is sent as text.
 * - The entity holds references that are not placeholders of the library (`&{name}`), a script whose text holds a backslash and
 *   a `${`, and the switch `executeAugmentationScript`: none is touched by a pull, a merge or a push.
 *   The entity also holds a secret, `rsFilter.clientSecret`, and the golden entity holds a reference
 *   (`&{idm.rs.client.secret}`) for it: a secret that is in the clear is never written (secrets are never exported in the
 *   clear), so a pull whose answer holds one writes a variable in its place and gives one notice that names the place and never
 *   holds the value; a reference, an encrypted value, no secret at all (the Cloud answer) and the stock reference of a
 *   ForgeOps deployment, `&{rs.client.secret|password}`, are written as the tenant has them. The rule, its names and its places
 *   have their rows in `IdmConfigOps.clearSecrets.unit.test.ts`; here the entity of this type is the one that is looked at.
 * - The pull sends the one request of the recorded run and of `readConfigEntity`, and reads the entity as it is (an export would
 *   put `${NAME}` back for a value of the state). The push sends the one PUT of `updateConfigEntity` after the command line has
 *   read the file with `readJsonFile`.
 * - The methods of the facade use the state of their instance, the push takes the reader and nothing else, and the descriptor
 *   says what the type is.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  chainOf,
  countingReader,
  HOST,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { parsedSource } from '../test/utils/SourceText';
import { readJsonFile } from '../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  exportConfigEntity,
  idmAuthenticationConfigType,
  mergeIdmAuthenticationConfig,
  pullIdmAuthenticationConfig,
  pushIdmAuthenticationConfig,
  readConfigEntity,
  splitIdmAuthenticationConfig,
  updateConfigEntity,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/idm-authentication', import.meta.url)
);
const PATH = 'idm-authentication-config/authentication.json';
const GOLDEN_FILE = join(GOLDEN, 'files', PATH);
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';

/** The entity as the tenant has it: a revision, a date of the last change, references, a script, keys out of order. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

describe('splitIdmAuthenticationConfig', () => {
  it('writes the references of the server, the script and the switch as they are', () => {
    const { content } = splitIdmAuthenticationConfig(entity()).fileSet.files[0];

    expect(content).toContain('"clientSecret": "&{idm.rs.client.secret}"');
    expect(content).not.toContain('\\&{');
    // the backslashes of the script are the ones of the entity, and its `${` is escaped like every other
    expect(content).toContain('/^a\\\\\\\\b$/');
    expect(content).toContain("keep \\\\${notAPlaceholder} as text'");
    expect(content).toContain('"executeAugmentationScript": false');
  });

  it('writes the entity of a stock deployment of ForgeOps as the tenant has it: the stock reference is a reference, the mappings are not looked into', () => {
    const stock = {
      _id: 'authentication',
      rsFilter: {
        clientId: 'idm-resource-server',
        clientSecret: '&{rs.client.secret|password}',
        tokenIntrospectUrl:
          'https://openam-matrix.example.com/am/oauth2/introspect',
        scopes: ['fr:idm:*'],
        cache: { maxTimeout: '300 seconds' },
        staticUserMapping: [
          {
            subject: 'amadmin',
            localUser: 'internal/user/openidm-admin',
            roles: ['internal/role/openidm-authorized'],
          },
        ],
        subjectMapping: [
          {
            queryOnResource: 'managed/user',
            propertyMapping: { sub: '_id' },
            userRoles: 'authzRoles/*',
          },
        ],
        anonymousUserMapping: {
          localUser: 'internal/user/anonymous',
          roles: ['internal/role/openidm-reg'],
        },
      },
    };

    const { fileSet, findings } = splitIdmAuthenticationConfig(stock);

    expect(findings).toEqual([]);
    expect(fileSet.files).toHaveLength(1);
    expect(JSON.parse(fileSet.files[0].content).rsFilter.clientSecret).toBe(
      '&{rs.client.secret|password}'
    );
  });

  it('writes a variable for a secret that is in the clear, with one notice that names the place and never the value', () => {
    const clear = 'clear-secret-of-the-resource-server-4711';
    const { fileSet, findings } = splitIdmAuthenticationConfig({
      ...entity(),
      rsFilter: { ...(entity().rsFilter as object), clientSecret: clear },
    });

    expect(JSON.parse(fileSet.files[0].content).rsFilter.clientSecret).toBe(
      '${IDM_AUTHENTICATION_RSFILTER_CLIENTSECRET}'
    );
    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'authentication',
        message:
          'The value of rsFilter.clientSecret is not written: the file has ${IDM_AUTHENTICATION_RSFILTER_CLIENTSECRET} in its place, and a push fills it from the variable of that name.',
      },
    ]);
    expect(JSON.stringify({ fileSet, findings })).not.toContain(clear);
  });

  it('owns the folder `idm-authentication-config`, and keeps no `_rev`', () => {
    const { fileSet: set, findings } = splitIdmAuthenticationConfig(entity());

    expect(findings).toEqual([]);
    expect(set.ownedFolders).toEqual(['idm-authentication-config']);
    expect(set.files.map((file) => file.path)).toEqual([PATH]);
    expect(JSON.parse(set.files[0].content)._rev).toBeUndefined();
  });
});

describe('mergeIdmAuthenticationConfig', () => {
  it('gives what an import takes: the entity under its id, with its `${` as text again and no `_rev`', async () => {
    const merged = await mergeIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual(['authentication']);
    expect(merged.idm.authentication._rev).toBeUndefined();
    expect(JSON.stringify(merged.idm.authentication)).toContain(
      "keep ${notAPlaceholder} as text'"
    );
  });

  it('takes `&{name}` for what it is, text: no value is needed, none is looked up, the entity is the file', async () => {
    const text = JSON.stringify({
      _id: 'authentication',
      rsFilter: { clientSecret: '&{idm.rs.client.secret}' },
    });
    const state = newState();
    // a state that holds a value for the name inside the reference changes nothing
    state.setEnv('idm.rs.client.secret', 'a-value-that-must-stay-out-of-it');

    const merged = await mergeIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(merged.idm.authentication).toEqual(JSON.parse(text));
  });

  it('fills a placeholder with the value that the state holds', async () => {
    const state = newState();
    state.setEnv('RS_CLIENT_ID', 'filled-by-the-state');
    const text = JSON.stringify({
      _id: 'authentication',
      rsFilter: { clientId: '${RS_CLIENT_ID}' },
    });

    const merged = await mergeIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(
      (merged.idm.authentication as { rsFilter: unknown }).rsFilter
    ).toEqual({ clientId: 'filled-by-the-state' });
  });
});

describe('pullIdmAuthenticationConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: 'authentication', state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullIdmAuthenticationConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/authentication`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/authentication`, data: undefined },
    ]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('RS_CLIENT_ID', 'idm-resource-server');
    // an export would write `${RS_CLIENT_ID}` for that value: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: 'authentication', state })).idm
          .authentication
      )
    ).toContain('${RS_CLIENT_ID}');

    answer({ data: entity() });
    const { fileSet } = await pullIdmAuthenticationConfig({ state });

    expect(fileSet.files[0].content).toContain(
      '"clientId": "idm-resource-server"'
    );
    expect(fileSet.files[0].content).not.toContain('RS_CLIENT_ID');
  });

  it('gives the golden file set, and no findings, for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    const result = await pullIdmAuthenticationConfig({ state: newState() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('writes a variable for a secret that the answer holds in the clear: one request, one notice, and no error', async () => {
    const clear = 'clear-secret-of-the-resource-server-4711';
    const requests = answer({
      data: {
        ...entity(),
        rsFilter: { ...(entity().rsFilter as object), clientSecret: clear },
      },
    });

    const result = await pullIdmAuthenticationConfig({ state: newState() });

    expect(seen(requests)).toHaveLength(1);
    expect(result.fileSet.files).toHaveLength(1);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
    expect(JSON.stringify(result)).not.toContain(clear);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullIdmAuthenticationConfig({
      state: newState(),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entity authentication');
    expect(error.originalErrors).toHaveLength(1);
  });
});

describe('pushIdmAuthenticationConfig', () => {
  it('sends the same request as `updateConfigEntity` after the command line has read the file: one PUT, the same url, the same body, no query', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: 'authentication' } });
    await updateConfigEntity({
      entityId: fromFile._id,
      entityData: fromFile,
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: 'authentication' } });
    await pushIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: `${CONFIG_URL}/authentication` },
    ]);
    // no wait: the url holds no query
    expect(seen(requests)[0].url).not.toContain('?');
  });

  it('sends a `${NAME}` that the file holds escaped and the state holds a value for as text', async () => {
    const state = newState();
    state.setEnv('NAME', 'filled-by-the-state');
    const requests = answer({ data: { _id: 'authentication' } });
    // the file as a pull writes it: the `${` of the text `${NAME}` is escaped
    const text = JSON.stringify({ _id: 'authentication', note: '\\${NAME}' });

    const outcomes = await pushIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(outcomes).toEqual([{ id: 'authentication' }]);
    expect(JSON.parse(String(seen(requests)[0].data)).note).toBe('${NAME}');
  });

  it('fills a `${NAME}` that the file holds unescaped, as the merge of every type does', async () => {
    const state = newState();
    state.setEnv('NAME', 'filled-by-the-state');
    const requests = answer({ data: { _id: 'authentication' } });
    const text = JSON.stringify({ _id: 'authentication', note: '${NAME}' });

    await pushIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(JSON.parse(String(seen(requests)[0].data)).note).toBe(
      'filled-by-the-state'
    );
  });

  it('writes with the update and not with the import: a refusal of the tenant is the error of the update, with no layer of an import', async () => {
    answer({ status: 500, data: { code: 500, message: 'no' } });

    const outcomes = await pushIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('authentication');
    const messages = chainOf(outcomes[0].error).map(
      (error) => (error as Error).message
    );
    expect(messages).toContain('Error updating config entity authentication');
    expect(messages.join(' | ')).not.toContain('importing');
    // and the failure does not name the KBA configuration, as the old message of the command line did
    expect(messages.join(' | ')).not.toContain('selfservice.kba');
  });

  it('sends the references of the server, the script and the switch as they are, and needs no value for them', async () => {
    const requests = answer({ data: { _id: 'authentication' } });

    const outcomes = await pushIdmAuthenticationConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: 'authentication' }]);
    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent.rsFilter.clientSecret).toBe('&{idm.rs.client.secret}');
    expect(sent.executeAugmentationScript).toBe(false);
    expect(sent.rsFilter.augmentSecurityContext.source).toBe(
      "if (/^a\\\\b$/.test(properties.name)) { logger.info('keep ${notAPlaceholder} as text'); }"
    );
  });

  it('pushes what a pull gave: the entity without the revision and the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet } = await pullIdmAuthenticationConfig({
      state: newState(),
    });
    const requests = answer({ data: {} });

    await pushIdmAuthenticationConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: newState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBeUndefined();
    expect(sent.lastChanged).toBeUndefined();
    expect(sent.rsFilter.subjectMapping[0].modifiedDate).toBeUndefined();
    expect(
      sent.rsFilter.staticUserMapping.map((m: { subject: string }) => m.subject)
    ).toEqual(['amadmin', 'idm-provisioning']);
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'idm-authentication-config/other.json': '{"_id":"access"}',
    });
    const requests = answer({ data: {} });

    await pushIdmAuthenticationConfig({ reader, state: newState() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
    expect(requests).toHaveLength(1);
  });

  it('does not go through `pushConfigEntity`, `importOneConfigEntity` or `importConfigEntities`: its write is `updateConfigEntity`', () => {
    const declaration = parsedSource('ops/IdmConfigOps.ts').statements.find(
      (statement): statement is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(statement) &&
        statement.name?.text === 'pushIdmAuthenticationConfig'
    );
    const identifiers: string[] = [];
    const walk = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) identifiers.push(node.text);
      ts.forEachChild(node, walk);
    };
    if (declaration) walk(declaration);

    expect(declaration).toBeDefined();
    expect(identifiers).toContain('updateConfigEntity');
    expect(identifiers).toContain('mergeAndWriteSingleton');
    expect(identifiers).not.toContain('pushConfigEntity');
    expect(identifiers).not.toContain('importOneConfigEntity');
    expect(identifiers).not.toContain('importConfigEntities');
  });
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = () => {
    const library = FrodoLib({ host: HOST, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, and the golden file set with no findings', async () => {
    const requests = answer({ data: entity() });

    const result = await instance().idm.config.pullIdmAuthenticationConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/authentication` },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: 'authentication' } });

    const outcomes = await instance().idm.config.pushIdmAuthenticationConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: 'authentication' }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushIdmAuthenticationConfig.length).toBe(1);
    expect(
      helpOf('pushIdmAuthenticationConfig')?.params.map((p) => p.name)
    ).toEqual(['reader']);
    expect(helpOf('pushIdmAuthenticationConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullIdmAuthenticationConfig')?.params).toEqual([]);
  });

  it('says in the help that a pull writes a variable for a secret in the clear, and never the value of one', () => {
    const text = helpOf('pullIdmAuthenticationConfig')?.description ?? '';

    expect(text).toContain('clientSecret');
    expect(text).toContain('${IDM_AUTHENTICATION_RSFILTER_CLIENTSECRET}');
    expect(text).toContain('never the value');
    expect(text).toContain('&{rs.client.secret|password}');
    expect(text).not.toMatch(/--|command line|FRODO_|\.md\b/);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(idmAuthenticationConfigType.pull).toBe(pullIdmAuthenticationConfig);
    expect(idmAuthenticationConfigType.push).toBe(pushIdmAuthenticationConfig);
  });
});
