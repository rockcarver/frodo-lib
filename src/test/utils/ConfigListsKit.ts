import {
  pullConnectorDefinitionsConfig,
  pushConnectorDefinitionsConfig,
} from '../../ops/ConnectorOps';
import {
  pullOrgPrivilegesConfig,
  pushOrgPrivilegesConfig,
} from '../../ops/IdmConfigOps';
import {
  pullManagedObjectsConfig,
  pushManagedObjectsConfig,
} from '../../ops/ManagedObjectSchemaOps';
import {
  pullConnectorMappingsConfig,
  pushConnectorMappingsConfig,
} from '../../ops/MappingOps';
import { type PullResult, type PushOutcome } from '../../ops/OpsTypes';
import {
  pullRemoteProxiesConfig,
  pushRemoteProxiesConfig,
} from '../../ops/RemoteProxyOps';
import {
  pullSecretMappingsConfig,
  pushSecretMappingsConfig,
} from '../../ops/SecretStoreOps';
import { type State } from '../../shared/State';
import { type FileSetReader } from '../../utils/FileSetUtils';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type RoutedTenant,
} from './AgentFamilyKit';
import { jsonText } from './NamedListsKit';

/**
 * The six configuration types of this table (the organization privileges, the secret mappings, the remote proxies, the
 * connector definitions, the connector mappings and the managed objects) whose pull and push of a file set can be narrowed to
 * one object by its id or its name: what the tenant answers for each, what the files of an object are, what is written for it,
 * and the call. The tests of the selection and of what a call without one does use it. Test-only: nothing here touches a
 * tenant, a file or the real home.
 */

export type ConfigListType = {
  /** The key of the type in the registry. */
  key: string;
  /** The folder of the files of the objects in a file set. */
  folder: string;
  /** Whether each object has a folder of its own. */
  folders: boolean;
  /** Whether the objects are known by their name and not by an `_id`. */
  named: boolean;
  /** What `{ id }` takes for the object called `name`. */
  idOf: (name: string) => string;
  /** What `{ name }` takes for it. */
  nameOf: (name: string) => string;
  /** The path of the JSON of the object. `at` is the name of the folder or file, `name` unless given. */
  jsonPath: (at: string) => string;
  /** The files of the object as a push reads them. `more` changes the members of the JSON. */
  files: (
    name: string,
    more?: Record<string, unknown>,
    at?: string
  ) => Record<string, string>;
  /** A tenant that holds the objects with the names, and answers every write. */
  tenant: (names?: string[], extra?: unknown[]) => RoutedTenant;
  /** The names of the objects that the requests wrote, in order. */
  written: (requests: ReturnType<RoutedTenant['requests']>) => string[];
  pull: (parameters: { select?: unknown; state: State }) => Promise<PullResult>;
  push: (parameters: {
    reader: FileSetReader;
    select?: unknown;
    state: State;
  }) => Promise<PushOutcome[]>;
};

const puts = (requests: ReturnType<RoutedTenant['requests']>) =>
  requests.filter(({ method }) => method === 'PUT');

/** The names at the end of the paths of the writes, without the prefix of an id. */
const writtenByPath = (
  requests: ReturnType<RoutedTenant['requests']>,
  before: string
) =>
  puts(requests).map(({ path }) =>
    decodeURIComponent(path.slice(path.lastIndexOf(before) + before.length))
  );

const echo = ({ body }: { body: unknown }) => ({ data: body as never });

/**
 * The names of the entries that each write of a whole configuration changed: the entry whose script is the one of a file, which
 * ends with a newline, as the script of the tenant does not.
 */
const writtenInList = (
  requests: ReturnType<RoutedTenant['requests']>,
  member: string
): string[] =>
  puts(requests).map(({ body }) => {
    const entries = (body as Record<string, unknown>)[member] as {
      name: string;
      onCreate?: { source?: string };
    }[];
    return (
      entries.find((entry) => entry.onCreate?.source?.endsWith('\n'))?.name ??
      ''
    );
  });

const REALMS = ['/', 'alpha'];

const MAPPINGS_OF_STORE = `${amRealm('alpha')}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings`;

const listTenant = (objects: unknown[]) =>
  routedTenant({
    'GET *': () => listAnswer(...(objects as Record<string, unknown>[])),
    'PUT *': echo,
  });

/** A script reference as a pull writes it. */
const scriptReference = (file: string) => ({ type: 'text/javascript', file });

/** A type whose objects have a folder, with one script in `onCreate`. */
const folderFiles = (
  folder: string,
  at: string,
  json: Record<string, unknown>,
  name: string
): Record<string, string> => ({
  [`${folder}/${at}/${at}.json`]: jsonText({
    onCreate: scriptReference(`${at}.onCreate.js`),
    ...json,
  }),
  [`${folder}/${at}/${at}.onCreate.js`]: `// ${name}\n`,
});

const mappingOfTenant = (name: string) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
  onCreate: { type: 'text/javascript', source: `// ${name}` },
});

const managedOfTenant = (name: string) => ({
  name,
  onCreate: { type: 'text/javascript', source: `// ${name}` },
});

const proxyOfTenant = (name: string) => ({
  _id: `external.idm/${name}`,
  _rev: '-1',
  authType: 'bearer',
  clientId: `${name}-client`,
  clientSecret: 'sample-secret',
  enabled: true,
  instanceUrl: 'https://zion.example.com/openidm/',
  tokenEndpoint: 'https://zion.example.com/am/oauth2/access_token',
});

const connectorOfTenant = (name: string) => ({
  _id: `provisioner.openicf/${name}`,
  _rev: '-1',
  enabled: true,
  configurationProperties: { host: 'zion.example.com', password: 'sample' },
});

export const CONFIG_LIST_TYPES: Record<string, ConfigListType> = {
  'org-privileges': {
    key: 'org-privileges',
    folder: 'org-privileges',
    folders: false,
    named: false,
    idOf: (name) => `${name}OrgPrivileges`,
    nameOf: (name) => `${name}OrgPrivileges`,
    jsonPath: (at) => `org-privileges/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`org-privileges/${at}.json`]: jsonText({
        _id: `${name}OrgPrivileges`,
        owner: name,
        ...more,
      }),
    }),
    tenant: (names = [], extra = []) =>
      routedTenant({
        [REALMS_ROUTE]: realmsAnswer('/', ...names),
        'GET /openidm/config/privilegeAssignments': {
          data: { _id: 'privilegeAssignments', assignments: [] },
        },
        ...Object.fromEntries(
          names.map((name) => [
            `GET /openidm/config/${name}OrgPrivileges`,
            {
              data: {
                _id: `${name}OrgPrivileges`,
                _rev: '-1',
                owner: name,
              },
            },
          ])
        ),
        ...Object.fromEntries(
          (extra as [string, never][]).map(([route, answer]) => [route, answer])
        ),
        'PUT *': echo,
      }),
    written: (requests) =>
      writtenByPath(requests, '/openidm/config/').map((id) =>
        id.replace(/OrgPrivileges$/, '')
      ),
    pull: pullOrgPrivilegesConfig as ConfigListType['pull'],
    push: pushOrgPrivilegesConfig as ConfigListType['push'],
  },
  'secret-mappings': {
    key: 'secret-mappings',
    folder: 'realms/alpha/secret-mappings',
    folders: false,
    named: false,
    idOf: (name) => name,
    nameOf: (name) => name,
    jsonPath: (at) => `realms/alpha/secret-mappings/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`realms/alpha/secret-mappings/${at}.json`]: jsonText({
        _id: name,
        secretId: name,
        aliases: [`esv-${name}`],
        ...more,
      }),
    }),
    tenant: (names = [], extra = []) =>
      routedTenant({
        [REALMS_ROUTE]: realmsAnswer(...REALMS),
        [`GET ${MAPPINGS_OF_STORE}?_queryFilter=true`]: listAnswer(
          ...names.map((name) => ({
            _id: name,
            _rev: '-1',
            secretId: name,
            aliases: [`esv-${name}`],
          })),
          ...(extra as Record<string, unknown>[])
        ),
        'PUT *': echo,
      }),
    written: (requests) => writtenByPath(requests, '/mappings/'),
    pull: pullSecretMappingsConfig as ConfigListType['pull'],
    push: pushSecretMappingsConfig as ConfigListType['push'],
  },
  'remote-proxies': {
    key: 'remote-proxies',
    folder: 'remote-proxies',
    folders: false,
    named: false,
    idOf: (name) => `external.idm/${name}`,
    nameOf: (name) => name,
    jsonPath: (at) => `remote-proxies/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`remote-proxies/${at}.json`]: jsonText({
        ...proxyOfTenant(name),
        _rev: undefined,
        ...more,
      }),
    }),
    tenant: (names = [], extra = []) =>
      listTenant([...names.map(proxyOfTenant), ...extra]),
    written: (requests) => writtenByPath(requests, '/external.idm/'),
    pull: pullRemoteProxiesConfig as ConfigListType['pull'],
    push: pushRemoteProxiesConfig as ConfigListType['push'],
  },
  'connector-definitions': {
    key: 'connector-definitions',
    folder: 'sync/connectors',
    folders: false,
    named: false,
    idOf: (name) => `provisioner.openicf/${name}`,
    nameOf: (name) => name,
    jsonPath: (at) => `sync/connectors/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`sync/connectors/${at}.json`]: jsonText({
        ...connectorOfTenant(name),
        _rev: undefined,
        ...more,
      }),
    }),
    tenant: (names = [], extra = []) =>
      listTenant([...names.map(connectorOfTenant), ...extra]),
    written: (requests) => writtenByPath(requests, '/provisioner.openicf/'),
    pull: pullConnectorDefinitionsConfig as ConfigListType['pull'],
    push: pushConnectorDefinitionsConfig as ConfigListType['push'],
  },
  'connector-mappings': {
    key: 'connector-mappings',
    folder: 'sync/mappings',
    folders: true,
    named: true,
    idOf: (name) => name,
    nameOf: (name) => name,
    jsonPath: (at) => `sync/mappings/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles(
        'sync/mappings',
        at,
        {
          name,
          source: 'managed/alpha_user',
          target: `system/${name}/account`,
          ...more,
        },
        name
      ),
    tenant: (names = [], extra = []) =>
      routedTenant({
        // a fresh answer for every read: the push changes the list that it was given
        'GET /openidm/config/sync': () => ({
          data: {
            _id: 'sync',
            mappings: [...names.map(mappingOfTenant), ...extra],
          } as never,
        }),
        "GET /openidm/config?_queryFilter=_id%20sw%20'mapping'": listAnswer(),
        'PUT *': echo,
      }),
    written: (requests) => writtenInList(requests, 'mappings'),
    pull: pullConnectorMappingsConfig as ConfigListType['pull'],
    push: pushConnectorMappingsConfig as ConfigListType['push'],
  },
  'managed-objects': {
    key: 'managed-objects',
    folder: 'managed-objects',
    folders: true,
    named: true,
    idOf: (name) => name,
    nameOf: (name) => name,
    jsonPath: (at) => `managed-objects/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles('managed-objects', at, { name, ...more }, name),
    tenant: (names = [], extra = []) =>
      routedTenant({
        // a fresh answer for every read: the push changes the list that it was given
        'GET /openidm/config/managed': () => ({
          data: {
            _id: 'managed',
            objects: [...names.map(managedOfTenant), ...extra],
          } as never,
        }),
        'PUT *': echo,
      }),
    written: (requests) => writtenInList(requests, 'objects'),
    pull: pullManagedObjectsConfig as ConfigListType['pull'],
    push: pushManagedObjectsConfig as ConfigListType['push'],
  },
};

/** The keys of the types, for a test that runs for each of them. */
export const CONFIG_LIST_KEYS = Object.keys(CONFIG_LIST_TYPES);

/**
 * A file set for a push with the ways that a file can be wrong: two good objects, one that is not JSON, a number, a list, one
 * whose placeholder has no value, one with no id, one with an id that is not of the type, a second file with the id of the
 * first, and, for a type whose objects have folders, a folder without its JSON and a script that is not there.
 * @param {ConfigListType} type the type
 * @returns {Record<string, string>} the files
 */
export function roughConfigFiles(type: ConfigListType): Record<string, string> {
  const noId = type.named ? { name: undefined } : { _id: undefined };
  const wrongId = type.named ? { name: 7 } : { _id: '../x' };
  return {
    ...type.files('zion'),
    ...type.files('matrix'),
    [type.jsonPath('broken')]: '{ not json',
    [type.jsonPath('number')]: '5\n',
    [type.jsonPath('list')]: '[]\n',
    ...type.files('unfilled', { note: '${ZION_MISSING}' }),
    ...type.files('noid', noId),
    ...type.files('wrongid', wrongId),
    ...type.files('zion', {}, 'twin'),
    ...(type.folders
      ? {
          [`${type.folder}/nojson/notes.txt`]: 'no json\n',
          ...type.files('lost', { onCreate: scriptReference('missing.js') }),
        }
      : {}),
  };
}
