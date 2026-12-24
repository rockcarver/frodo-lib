import { createHash } from 'node:crypto';
import {
  pullEmailTemplatesConfig,
  pushEmailTemplatesConfig,
} from '../../ops/EmailTemplateOps';
import {
  pullEndpointsConfig,
  pullLocalesConfig,
  pullSchedulesConfig,
  pushEndpointsConfig,
  pushLocalesConfig,
  pushSchedulesConfig,
} from '../../ops/IdmConfigOps';
import {
  pullInternalRolesConfig,
  pushInternalRolesConfig,
} from '../../ops/InternalRoleOps';
import {
  pullCustomNodesConfig,
  pushCustomNodesConfig,
} from '../../ops/NodeOps';
import { type PullResult, type PushOutcome } from '../../ops/OpsTypes';
import { type State } from '../../shared/State';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { routedTenant, type RoutedTenant } from './AgentFamilyKit';
import { chainOf } from './FileSetTestKit';

/**
 * The six types whose pull and push of a file set can be narrowed to one object by its id or its name, in one table: what the
 * tenant answers for each, what the files of an object are, and the call. The tests of the selection and of what a call without
 * one does use it. Test-only: nothing here touches a tenant, a file or the real home.
 */

/** The text of a JSON file as a pull writes it. */
export const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

export type NamedType = {
  /** The key of the type in the registry. */
  key: string;
  /** The folder of the type in a file set. */
  folder: string;
  /** Whether each object has a folder of its own. */
  folders: boolean;
  /** The id of the object that is called `name`. */
  idOf: (name: string) => string;
  /** The object as the tenant has it. */
  tenant: (name: string, more?: Record<string, unknown>) => unknown;
  /** The path of the JSON of the object. `at` is the name of the folder or file, `name` unless given. */
  jsonPath: (at: string) => string;
  /** The files of the object as a pull writes them, by path. `more` changes the members of the JSON. */
  files: (
    name: string,
    more?: Record<string, unknown>,
    at?: string
  ) => Record<string, string>;
  /** The method and the start of the path of the write of the object. */
  write: (name: string) => string;
  pull: (parameters: { select?: unknown; state: State }) => Promise<PullResult>;
  push: (parameters: {
    reader: FileSetReader;
    select?: unknown;
    state: State;
  }) => Promise<PushOutcome[]>;
};

const folderFiles = (
  folder: string,
  at: string,
  json: Record<string, unknown>,
  texts: Record<string, string>
): Record<string, string> => ({
  [`${folder}/${at}/${at}.json`]: jsonText(json),
  ...Object.fromEntries(
    Object.entries(texts).map(([file, text]) => [
      `${folder}/${at}/${file}`,
      text,
    ])
  ),
});

export const NAMED_TYPES: Record<string, NamedType> = {
  'custom-nodes': {
    key: 'custom-nodes',
    folder: 'custom-nodes/nodes',
    folders: true,
    idOf: (name) => `${name}-1`,
    tenant: (name, more = {}) => ({
      _id: `${name}-1`,
      _rev: '-1',
      displayName: name,
      serviceName: name,
      outcomes: ['out'],
      script: `// ${name}\naction.goTo("out");`,
      ...more,
    }),
    jsonPath: (at) => `custom-nodes/nodes/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles(
        'custom-nodes/nodes',
        at,
        {
          _id: `${name}-1`,
          displayName: name,
          outcomes: ['out'],
          script: { file: `${at}.js` },
          serviceName: name,
          ...more,
        },
        { [`${at}.js`]: `// ${name}\naction.goTo("out");\n` }
      ),
    write: () => 'POST /am/json/node-designer/node-type',
    pull: pullCustomNodesConfig as NamedType['pull'],
    push: pushCustomNodesConfig as NamedType['push'],
  },
  endpoints: {
    key: 'endpoints',
    folder: 'endpoints',
    folders: true,
    idOf: (name) => `endpoint/${name}`,
    tenant: (name, more = {}) => ({
      _id: `endpoint/${name}`,
      _rev: '-1',
      type: 'text/javascript',
      source: `// ${name}\nreturn {};`,
      ...more,
    }),
    jsonPath: (at) => `endpoints/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles(
        'endpoints',
        at,
        {
          _id: `endpoint/${name}`,
          file: `${at}.js`,
          type: 'text/javascript',
          ...more,
        },
        { [`${at}.js`]: `// ${name}\nreturn {};\n` }
      ),
    write: (name) => `PUT /openidm/config/endpoint/${name}`,
    pull: pullEndpointsConfig as NamedType['pull'],
    push: pushEndpointsConfig as NamedType['push'],
  },
  schedules: {
    key: 'schedules',
    folder: 'schedules',
    folders: true,
    idOf: (name) => `schedule/${name}`,
    tenant: (name, more = {}) => ({
      _id: `schedule/${name}`,
      _rev: '-1',
      type: 'cron',
      invokeService: 'script',
      invokeContext: {
        script: { type: 'text/javascript', source: `// ${name}` },
      },
      ...more,
    }),
    jsonPath: (at) => `schedules/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles(
        'schedules',
        at,
        {
          _id: `schedule/${name}`,
          invokeContext: {
            script: { type: 'text/javascript', file: `${at}.js` },
          },
          invokeService: 'script',
          type: 'cron',
          ...more,
        },
        { [`${at}.js`]: `// ${name}\n` }
      ),
    write: (name) => `PUT /openidm/config/schedule/${name}`,
    pull: pullSchedulesConfig as NamedType['pull'],
    push: pushSchedulesConfig as NamedType['push'],
  },
  locales: {
    key: 'locales',
    folder: 'locales',
    folders: false,
    idOf: (name) => `uilocale/${name}`,
    tenant: (name, more = {}) => ({
      _id: `uilocale/${name}`,
      _rev: '-1',
      title: name,
      ...more,
    }),
    jsonPath: (at) => `locales/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`locales/${at}.json`]: jsonText({
        _id: `uilocale/${name}`,
        title: name,
        ...more,
      }),
    }),
    write: (name) => `PUT /openidm/config/uilocale/${name}`,
    pull: pullLocalesConfig as NamedType['pull'],
    push: pushLocalesConfig as NamedType['push'],
  },
  'internal-roles': {
    key: 'internal-roles',
    folder: 'internal-roles',
    folders: false,
    idOf: (name) => `id-${name}`,
    tenant: (name, more = {}) => ({
      _id: `id-${name}`,
      _rev: '-1',
      name,
      privileges: [{ name: 'p', path: 'managed/alpha_user', permissions: [] }],
      ...more,
    }),
    jsonPath: (at) => `internal-roles/${at}.json`,
    files: (name, more = {}, at = name) => ({
      [`internal-roles/${at}.json`]: jsonText({
        _id: `id-${name}`,
        name,
        privileges: [
          { name: 'p', path: 'managed/alpha_user', permissions: [] },
        ],
        ...more,
      }),
    }),
    write: (name) => `PUT /openidm/internal/role/id-${name}`,
    pull: pullInternalRolesConfig as NamedType['pull'],
    push: pushInternalRolesConfig as NamedType['push'],
  },
  'email-templates': {
    key: 'email-templates',
    folder: 'email-templates',
    folders: true,
    idOf: (name) => `emailTemplate/${name}`,
    tenant: (name, more = {}) => ({
      _id: `emailTemplate/${name}`,
      _rev: '-1',
      displayName: `The ${name} mail`,
      html: { en: `<p>${name}</p>` },
      ...more,
    }),
    jsonPath: (at) => `email-templates/${at}/${at}.json`,
    files: (name, more = {}, at = name) =>
      folderFiles(
        'email-templates',
        at,
        {
          _id: `emailTemplate/${name}`,
          displayName: `The ${name} mail`,
          html: { en: { file: `${at}.en.html` } },
          ...more,
        },
        { [`${at}.en.html`]: `<p>${name}</p>\n` }
      ),
    write: (name) => `PUT /openidm/config/emailTemplate/${name}`,
    pull: pullEmailTemplatesConfig as NamedType['pull'],
    push: pushEmailTemplatesConfig as NamedType['push'],
  },
};

/** The keys of the types, for a test that runs for each of them. */
export const NAMED_KEYS = Object.keys(NAMED_TYPES);

/**
 * A tenant that answers every list read with the given objects, and every write with what it got.
 * @param {unknown[]} objects what every list answers
 * @returns {RoutedTenant} the tenant
 */
export function listingTenant(objects: unknown[] = []): RoutedTenant {
  const list = {
    result: objects,
    resultCount: objects.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
  return routedTenant({
    'GET *': () => ({ data: list as never }),
    'PUT *': ({ body }) => ({ data: body as never }),
    'POST *': ({ body }) => ({ data: body as never }),
  });
}

/** What a pull gave and what the tenant saw of it, as plain data. */
export const pulledData = (tenant: RoutedTenant, result: PullResult) => ({
  requests: tenant.requests(),
  files: result.fileSet.files,
  ownedFolders: result.fileSet.ownedFolders,
  findings: result.findings,
});

/** The outcomes of a push as plain data: the messages and codes of the errors, never their stacks. */
export const outcomeData = (outcomes: PushOutcome[]) =>
  outcomes.map((outcome) => ({
    ...outcome,
    error: outcome.error
      ? chainOf(outcome.error).map((error) => ({
          message: (error as Error).message,
          code: (error as { code?: unknown }).code,
        }))
      : undefined,
  }));

/** What a push gave and what the tenant saw of it, as plain data. */
export const pushedData = (tenant: RoutedTenant, outcomes: PushOutcome[]) => ({
  requests: tenant.requests(),
  outcomes: outcomeData(outcomes),
});

/** The digest of a value: the SHA-256 of its JSON. */
export const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * A file set for a push with every way that a file can be wrong: two good objects, one that is not JSON, one whose
 * placeholder has no value, one with no id, one with an id that is not of the type, a second file with the id of the first,
 * and, for a type whose objects have folders, a folder without its JSON and references that are missing or leave the folder.
 * @param {NamedType} type the type
 * @returns {Record<string, string>} the files
 */
export function roughFiles(type: NamedType): Record<string, string> {
  return {
    ...type.files('zion'),
    ...type.files('matrix'),
    [type.jsonPath('broken')]: '{ not json',
    [type.jsonPath('number')]: '5\n',
    [type.jsonPath('list')]: '[]\n',
    ...type.files('unfilled', { note: '${ZION_MISSING}' }),
    ...type.files('noid', { _id: undefined }),
    ...type.files('wrongid', { _id: '../x' }),
    ...type.files('zion', {}, 'twin'),
    ...(type.folders
      ? {
          [`${type.folder}/nojson/notes.txt`]: 'no json\n',
          ...type.files('lost', reference(type, 'missing.js')),
          ...type.files('leaving', reference(type, '../../outside.js')),
        }
      : {}),
  };
}

/** The members of a JSON that refer to a file of the given name. A custom node does not read its reference. */
export function reference(
  type: NamedType,
  file: string
): Record<string, unknown> {
  if (type.key === 'schedules') {
    return {
      invokeContext: { script: { type: 'text/javascript', file } },
    };
  }
  if (type.key === 'email-templates') return { html: { en: { file } } };
  return { file };
}
