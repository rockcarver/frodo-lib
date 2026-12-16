import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../../lib/FrodoLib';
import { type PushOutcome } from '../../ops/OpsTypes';
import { splitServicesConfig } from '../../ops/ServiceOps';
import { splitThemesConfig } from '../../ops/ThemeOps';
import { type FileSetReader } from '../../utils/FileSetUtils';
import {
  amRealm,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
  type RoutedTenant,
} from './AgentFamilyKit';

/**
 * What the tests of the pull and the push of the themes and of the services share: the golden entities, a tenant that holds
 * themes or services and answers the requests of the two types, and the reader that lists the folder `realms` in an order that
 * is none of the orders under test. Test-only: nothing here touches a tenant or a file of a user.
 */

const GOLDEN_ROOT = fileURLToPath(new URL('../golden', import.meta.url));

/** The themes of the golden folder, by realm, as the tenant holds them. */
export const THEME_ENTITIES: Record<string, Record<string, any>[]> = JSON.parse(
  readFileSync(join(GOLDEN_ROOT, 'themes', 'entities.json'), 'utf8')
);

/** The services of the golden folder, by realm, as the tenant answers them (with their next descendents). */
export const SERVICE_ENTITIES: Record<string, Record<string, any>[]> =
  JSON.parse(
    readFileSync(join(GOLDEN_ROOT, 'services', 'entities.json'), 'utf8')
  );

/** The entity of IDM that holds the themes of every realm. */
export const THEME_ENTITY = '/openidm/config/ui/themerealm';
export const THEME_READ = `GET ${THEME_ENTITY}`;
export const THEME_WRITE = `PUT ${THEME_ENTITY}`;

/**
 * A tenant that holds the themes given, keeps what it is sent (the answer of a read is a copy of what it holds), answers a write
 * with what it was sent, and lists the realms that hold themes.
 * @param {Record<string, unknown[]>} realm the themes of each realm
 * @param {Record<string, Route>} more routes that are added to the tenant, or replace one of its own
 * @param {{ scope?: string; deployment?: string }} options the scope of the token and the deployment type
 * @returns {RoutedTenant & { held(): Record<string, any[]> }} the tenant, and what it holds now
 */
export function themesTenant(
  realm: Record<string, unknown[]> = THEME_ENTITIES,
  more: Record<string, Route> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant & { held(): Record<string, any[]> } {
  let current: unknown = {
    _id: 'ui/themerealm',
    realm: structuredClone(realm),
  };
  const tenant = routedTenant(
    {
      [REALMS_ROUTE]: realmsAnswer(...Object.keys(realm)),
      [THEME_READ]: () => ({ data: structuredClone(current) as never }),
      [THEME_WRITE]: ({ body }) => {
        current = structuredClone(body);
        return { data: body as never };
      },
      ...more,
    },
    options
  );
  return Object.assign(tenant, {
    held: () => (current as { realm: Record<string, any[]> }).realm,
  });
}

/** The base of the paths of the services of a realm. */
export const SERVICES = (realm: string) =>
  `${amRealm(realm)}/realm-config/services`;
export const SERVICE_LIST = (realm: string) =>
  `POST ${SERVICES(realm)}?_action=nextdescendents`;
export const SERVICE_GET = (realm: string, id: string) =>
  `GET ${SERVICES(realm)}/${id}`;
export const SERVICE_DESCENDENTS = (realm: string, id: string) =>
  `POST ${SERVICES(realm)}/${id}?_action=nextdescendents`;
export const SERVICE_PUT = (realm: string, id: string) =>
  `PUT ${SERVICES(realm)}/${id}`;

/**
 * A tenant that holds the services given (an entry of a realm is a service with its next descendents), answers each read by what
 * it is, lists the realms that hold services, and answers every write with what it was sent.
 * @param {Record<string, unknown[]>} realms the services of each realm
 * @param {Record<string, Route>} more routes that are added to the tenant, or replace one of its own
 * @param {{ scope?: string; deployment?: string }} options the scope of the token and the deployment type
 * @returns {RoutedTenant} the tenant
 */
export function servicesTenant(
  realms: Record<string, Record<string, any>[]> = SERVICE_ENTITIES,
  more: Record<string, Route> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer(...Object.keys(realms)),
    // a copy: the library puts the answers of the writes of the descendents into the answer of the write of the service
    'PUT *': ({ body }) => ({ data: structuredClone(body) as never }),
  };
  for (const [realm, services] of Object.entries(realms)) {
    routes[SERVICE_LIST(realm)] = {
      data: {
        result: services.map((service) => ({
          _id: service._type._id,
          _type: service._type,
        })),
        resultCount: services.length,
        pagedResultsCookie: null,
      },
    };
    for (const service of services) {
      const { nextDescendents, ...own } = service;
      routes[SERVICE_GET(realm, service._type._id)] = {
        data: structuredClone(own),
      };
      routes[SERVICE_DESCENDENTS(realm, service._type._id)] = {
        data: { result: structuredClone(nextDescendents ?? []) },
      };
    }
  }
  return routedTenant({ ...routes, ...more }, options);
}

/**
 * A reader that lists the folder `realms` in the order given, whatever the order of the names is, and every other folder as the
 * reader below it does. The realms that it does not name are listed last, in the order that the reader below it has.
 * @param {FileSetReader} inner the reader below
 * @param {string[]} order the names of the folders of the realms, in the order they are to be listed in
 * @returns {FileSetReader} the reader
 */
export function realmsListedAs(
  inner: FileSetReader,
  order: string[]
): FileSetReader {
  return {
    readFile: (path) => inner.readFile(path),
    async listDirectory(path) {
      const entries = await inner.listDirectory(path);
      if (path !== 'realms' || entries === undefined) return entries;
      const place = (name: string) =>
        order.includes(name) ? order.indexOf(name) : order.length;
      return [...entries].sort((a, b) => place(a.name) - place(b.name));
    },
  };
}

/**
 * A library instance that talks to a tenant of the tests with the token of its state.
 * @param {RoutedTenant} tenant the tenant
 * @returns {ReturnType<typeof FrodoLib>} the library
 */
export function facadeOf(tenant: RoutedTenant) {
  const library = FrodoLib({
    host: tenant.state.getHost(),
    deploymentType: tenant.state.getDeploymentType(),
  });
  library.state.setUseBearerTokenForAmApis(true);
  library.state.setBearerTokenMeta(tenant.state.getBearerTokenMeta() as never);
  return library;
}

/**
 * Run something with a member of `Object.prototype` that no object should be read from, and take it away again.
 * @param {string} member the name of the member
 * @param {unknown} value what it holds
 * @param {() => Promise<T>} run what to run
 * @returns {Promise<T>} what it gives
 */
export async function withPolluted<T>(
  member: string,
  value: unknown,
  run: () => Promise<T>
): Promise<T> {
  Object.defineProperty(Object.prototype, member, {
    value,
    configurable: true,
    writable: true,
    enumerable: false,
  });
  try {
    return await run();
  } finally {
    delete (Object.prototype as unknown as Record<string, unknown>)[member];
  }
}

/** The files of the golden folder of the themes as a reader has them: what a pull gives for the golden themes. */
export const goldenThemeFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitThemesConfig({ themes: THEME_ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

/** The files of the golden folder of the services as a reader has them. */
export const goldenServiceFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitServicesConfig({ services: SERVICE_ENTITIES }).fileSet.files.map(
      (file) => [file.path, file.content]
    )
  );

/** The text of a JSON file as the library writes it. */
export const jsonOf = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** A service as an entry of the answer, with the members that matter. */
export const service = (id: unknown, more: object = {}) => ({
  _id: '',
  _rev: '1',
  _type: { _id: id, name: String(id), collection: false },
  ...more,
});

/** The id of each outcome, and whether it has an error and whether it is skipped, read as members of the outcome itself. */
export const summaryOf = (outcomes: PushOutcome[]) =>
  outcomes.map((outcome) => [
    outcome.id,
    Object.hasOwn(outcome, 'error') ? 'error' : undefined,
    Object.hasOwn(outcome, 'skipped') ? 'skipped' : undefined,
  ]);
