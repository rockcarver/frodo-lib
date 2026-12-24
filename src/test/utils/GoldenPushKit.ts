import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigTypeRegistry } from '../../ops/ConfigTypeRegistry';
import { type PushOutcome } from '../../ops/OpsTypes';
import {
  AI_PRIVILEGE_SCHEMA,
  amRealm,
  listAnswer,
  routedTenant,
  typesAnswer,
  typesRoute,
  type RoutedTenant,
} from './AgentFamilyKit';
import { chainOf, readerOf } from './FileSetTestKit';

/**
 * The push of the golden file set of a type, as it is or changed, through the registry of the configuration types, against a
 * tenant that answers each request by its verb and path and keeps the requests. Test-only: it reads the golden files, and
 * nothing here touches a tenant.
 */

/** The scope of the token: every api that the pushes write to, and the one that reads the ESVs. */
const SCOPE =
  'fr:am:* fr:idm:* fr:iga:* fr:idc:esv:read fr:idc:esv:update fr:idc:telemetry:read fr:idc:cookie-domain:* fr:idc:content-security-policy:*';

/** The realms of the golden files. */
const REALMS = ['alpha', 'bravo'];

/** The agent types that each realm of the tenant offers. */
const AGENT_TYPES = [
  'AIAgent',
  'CIMDProfile',
  'IdentityGatewayAgent',
  'J2EEAgent',
  'OAuth2Client',
  'RemoteConsentAgent',
  'SoftwarePublisher',
  'TrustedJwtIssuer',
  'WebAgent',
];

/**
 * The script that a journey of the golden files of the journeys needs, which that file set does not hold: without it the journey
 * is not pushed, and a push of it shows nothing.
 */
const JOURNEY_SCRIPT = '1d5f3a5e-6c0e-4b6e-9d57-0c1a2b3c4d5e';
const SCRIPT_CONTENT =
  'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/zion script.js';
const MORE_FILES: Record<string, Record<string, string>> = {
  journeys: {
    [`realms/alpha/scripts/scripts-config/${JOURNEY_SCRIPT}.json`]: `${JSON.stringify(
      {
        _id: JOURNEY_SCRIPT,
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        name: 'zion script',
        script: { file: SCRIPT_CONTENT },
      },
      null,
      2
    )}\n`,
    [`realms/alpha/scripts/${SCRIPT_CONTENT}`]: 'outcome = "true";\n',
  },
};

/** The keys of the types of the registry that have a push. */
export const PUSHED_TYPES: string[] = ConfigTypeRegistry.filter(
  ({ push }) => push
).map(({ key }) => key);

/** Every file below a folder, as its path relative to the folder. */
function filesBelow(folder: string, prefix = ''): string[] {
  return readdirSync(join(folder, prefix)).flatMap((name) => {
    const path = prefix === '' ? name : `${prefix}/${name}`;
    return statSync(join(folder, path)).isDirectory()
      ? filesBelow(folder, path)
      : [path];
  });
}

/**
 * The golden files of a type (`src/test/golden/<key>/files`, which every type of the registry has), and a value for every
 * placeholder that they hold themselves.
 * @param {string} key the key of the type
 * @returns {{ files: Record<string, string>; env: Record<string, string> }} the text of each file by path, and the values
 */
export function goldenFilesOf(key: string): {
  files: Record<string, string>;
  env: Record<string, string>;
} {
  const folder = join(process.cwd(), 'src/test/golden', key, 'files');
  const files: Record<string, string> = {
    ...Object.fromEntries(
      filesBelow(folder)
        .sort()
        .map((path) => [path, readFileSync(join(folder, path), 'utf8')])
    ),
    ...MORE_FILES[key],
  };
  const env: Record<string, string> = {};
  for (const text of Object.values(files)) {
    for (const [, name] of text.matchAll(/(?<!\\)\$\{([^}]*)\}/g)) {
      env[name.replace(/^BASE64:/, '')] = 'eg==';
    }
  }
  return { files, env };
}

/** A tenant that holds the ESVs of the golden files, lists nothing else, and answers every write with what it was sent. */
function tenantOfGolden(): RoutedTenant {
  const page = { result: [], resultCount: 0, pagedResultsCookie: null };
  const echo = ({ body }: { body: unknown }) => ({
    data: (body ?? {}) as never,
  });
  const made = routedTenant(
    {
      'GET /environment/variables': { data: page },
      'GET /environment/secrets': { data: page },
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      'GET /openidm/config/ui/themerealm': {
        data: { _id: 'ui/themerealm', realm: { alpha: [] } },
      },
      'GET /openidm/config/managed': {
        data: { _id: 'managed', objects: [] },
      },
      // the names that the golden AI agents use, which their push turns into ids
      'GET /openidm/managed/alpha_user?*': listAnswer(
        { _id: 'user-neo', userName: 'neo' },
        { _id: 'user-trinity', userName: 'trinity' }
      ),
      'GET /openidm/managed/alpha_application?*': listAnswer({
        _id: 'application-zion',
        name: 'Zion Portal',
      }),
      ...Object.fromEntries(
        REALMS.flatMap((realm) => [
          [typesRoute(realm), typesAnswer(...AGENT_TYPES)],
          [
            `GET /openidm/schema/managed/${realm}_aiagentprivilege`,
            { data: AI_PRIVILEGE_SCHEMA },
          ],

          ...AGENT_TYPES.map((type) => [
            `GET ${amRealm(realm)}/realm-config/agents/${type}?*`,
            listAnswer(),
          ]),
          [`GET ${amRealm(realm)}/realm-config/saml2?*`, listAnswer()],
          [
            `GET ${amRealm(realm)}/realm-config/authentication/authenticationtrees/trees?*`,
            listAnswer(),
          ],
        ])
      ),
      'GET *': { data: {} },
      'PUT *': echo,
      'POST *': echo,
      'PATCH *': echo,
      'DELETE *': { data: {} },
    },
    { scope: SCOPE }
  );
  made.state.setIsIGA(true);
  // the golden files name ESVs that this tenant does not hold, which is not what is looked at here
  made.state.setAllowUnresolvedEsvPlaceholders(true);
  return made;
}

/** An id as a push makes one for an object that the tenant does not hold. */
const UUID =
  /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

/** The requests with each id that the push made itself written the same way, so that two pushes can be compared. */
function withoutMadeIds<T>(
  requests: T,
  files: Record<string, string>,
  env: Record<string, string>
): T {
  const given = new Set(
    [...Object.values(files), ...Object.values(env)].join('\n').match(UUID)
  );
  return JSON.parse(
    JSON.stringify(requests).replace(UUID, (id) =>
      given.has(id) ? id : 'an-id-that-the-push-made'
    )
  ) as T;
}

/** What became of each object, with the message of its error and of every error below it. */
const told = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => ({
    id,
    errors: error
      ? chainOf(error).map((each) => (each as Error).message.split('\n')[0])
      : [],
  }));

/**
 * Push files of a type.
 * @param {string} key the key of the type
 * @param {Record<string, string>} files the files of the set
 * @param {Record<string, string>} env the values that the state holds
 * @returns what became of each object (`outcomes`), how many failed (`failed`), the messages of all errors (`errors`), every request that the tenant was sent (`requests`) and those that write (`writes`)
 */
export async function pushOfGolden(
  key: string,
  files: Record<string, string>,
  env: Record<string, string>
) {
  const made = tenantOfGolden();
  made.state.setEnvs(env);
  const { push } = ConfigTypeRegistry.find((each) => each.key === key)!;
  const outcomes = told(
    await push!({ reader: readerOf(files), state: made.state })
  );
  const requests = withoutMadeIds(made.requests(), files, env);
  return {
    outcomes,
    failed: outcomes.filter(({ errors }) => errors.length > 0).length,
    errors: outcomes.flatMap(({ errors }) => errors),
    requests,
    writes: requests.filter(({ method }) =>
      ['PUT', 'PATCH', 'POST'].includes(method)
    ),
  };
}
