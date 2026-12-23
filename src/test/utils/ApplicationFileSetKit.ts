import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ApplicationContents } from '../../ops/ApplicationOps';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  type Route,
} from './AgentFamilyKit';

/**
 * What the tests of the pull of the applications share: the sample applications of the golden folder, and a tenant that answers
 * every request of a pull from them. Test-only: made-up data, nothing here touches a tenant, a file system beyond the golden
 * folder, or the real home.
 */

/** The golden folder of the applications. */
export const APPLICATIONS_GOLDEN = join(
  fileURLToPath(new URL('../golden', import.meta.url)),
  'applications'
);

/** What the golden folder holds as the input of a split: what a pull reads. */
export type ApplicationsInput = {
  applications: Record<string, ApplicationContents[]>;
  scripts: Record<string, any[]>;
  circlesOfTrust: Record<string, any[]>;
};

const INPUT: ApplicationsInput = JSON.parse(
  readFileSync(join(APPLICATIONS_GOLDEN, 'entities.json'), 'utf8')
);

/** A copy of the sample applications, which a test may change. */
export const sampleInput = (): ApplicationsInput => structuredClone(INPUT);

/** The sample values that must never be in a file, a finding or an error. */
export const SAMPLE_SECRETS = [
  'sample-sae-value',
  'sample-basic-value',
  'sample-clear-secret-zion',
  'c2FtcGxlLWNpcGhlcg==',
  'sample-private-part',
];

const b64u = (text: string): string => Buffer.from(text).toString('base64url');

/** The route of the list of the applications of a realm; its query starts the same way whatever the fields are. */
export const APPLICATIONS = (realm: string) =>
  `GET /openidm/managed/${realm}_application?_queryFilter=true*`;
/** The route of the query of an application by its name. */
export const APPLICATION_BY_NAME = (realm: string) =>
  `GET /openidm/managed/${realm}_application?_queryFilter=name*`;
/** The route of the read of one application. */
export const APPLICATION = (realm: string, id: string) =>
  `GET /openidm/managed/${realm}_application/${id}?*`;
/** The route of the read of one OAuth2 client. */
export const CLIENT = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/realm-config/agents/OAuth2Client/${id}`;
/** The route of the list of the SAML2 providers of a realm. */
export const STUBS = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=true`;
/** The route of the query of a provider by its entity id. */
export const STUB_QUERY = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=entityId*`;
/** The route of the read of one provider. */
export const PROVIDER = (realm: string, location: string, entityId: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2/${location}/${b64u(entityId)}`;
/** The route of the metadata of a provider. */
export const METADATA = (realm: string, entityId: string) =>
  `GET /am/saml2/jsp/exportmetadata.jsp?entityid=${encodeURIComponent(entityId)}&realm=${realm}`;
/** The route of the read of one script. */
export const SCRIPT = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/scripts/${id}`;
/** The route of the list of the circles of trust of a realm. */
export const CIRCLES = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/federation/circlesoftrust?_queryFilter=true`;
/** The route of the read of one circle of trust. */
export const CIRCLE = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/realm-config/federation/circlesoftrust/${id}`;
/** The route of the query of every connector definition. */
export const CONNECTORS =
  "GET /openidm/config?_queryFilter=_id%20sw%20'provisioner.openicf'";
/** The route of the read of one connector definition. */
export const CONNECTOR = (name: string) =>
  `GET /openidm/config/provisioner.openicf/${name}`;
/** The route of the `sync` configuration (the legacy mappings). */
export const SYNC = 'GET /openidm/config/sync';
/** The route of the query of the mapping configurations. */
export const NEW_MAPPINGS = 'GET /openidm/config?*';

/** The entry of a provider in the list of a realm. */
const stubOf = (provider: any) => ({
  _id: provider.config._id,
  entityId: provider.config.entityId,
  location: provider.location,
  roles: ['serviceProvider'],
});

/** The routes of a tenant that holds the applications of an input, with everything that they name. */
export function readRoutes(
  input: ApplicationsInput = sampleInput()
): Record<string, Route> {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(input.applications)),
  };
  const mappings: any[] = [];
  const connectors = new Map<string, unknown>();
  for (const [realm, contents] of Object.entries(input.applications)) {
    const apps = contents as any[];
    routes[APPLICATIONS(realm)] = listAnswer(
      ...apps.map(({ record }) => record)
    );
    routes[APPLICATION_BY_NAME(realm)] = ({ path }) => {
      const filter = decodeURIComponent(path.split('_queryFilter=')[1]);
      const name = /name eq '(.*?)'(&|$)/.exec(filter)?.[1];
      return listAnswer(
        ...apps.map(({ record }) => record).filter((r) => r.name === name)
      );
    };
    const providers = new Map<string, any>();
    for (const {
      record,
      client,
      identityProvider,
      serviceProvider,
      connector,
      mappings: ofApplication,
    } of apps) {
      routes[APPLICATION(realm, record._id)] = { data: record };
      if (client) routes[CLIENT(realm, client._id)] = { data: client };
      for (const provider of [identityProvider, serviceProvider]) {
        if (provider) providers.set(provider.config.entityId, provider);
      }
      if (connector) {
        routes[CONNECTOR(connector._id.split('/')[1])] = { data: connector };
        connectors.set(connector._id, connector);
      }
      mappings.push(...(ofApplication ?? []));
    }
    const stubs = [...providers.values()].map(stubOf);
    routes[STUBS(realm)] = listAnswer(...stubs);
    routes[STUB_QUERY(realm)] = ({ path }) => {
      const filter = decodeURIComponent(path.split('_queryFilter=')[1]);
      const entityId = /entityId eq '(.*)'/.exec(filter)?.[1];
      return listAnswer(...stubs.filter((s) => s.entityId === entityId));
    };
    for (const provider of providers.values()) {
      const { location, config, metadata } = provider;
      routes[PROVIDER(realm, location, config.entityId)] = { data: config };
      routes[METADATA(realm, config.entityId)] = { data: metadata.join('\n') };
    }
    for (const script of input.scripts[realm] ?? []) {
      routes[SCRIPT(realm, script._id)] = { data: script };
    }
    const circles = input.circlesOfTrust[realm] ?? [];
    routes[CIRCLES(realm)] = listAnswer(...circles);
    for (const circle of circles) {
      routes[CIRCLE(realm, circle._id)] = { data: circle };
    }
  }
  // the `sync` configuration holds no `_id` and no `syncAfter` of a mapping; a mapping configuration holds no `mapping/` id
  routes[SYNC] = {
    data: {
      _id: 'sync',
      mappings: mappings
        .filter((m) => m._id.startsWith('sync/'))
        .map((mapping) => {
          const stored = { ...mapping };
          delete stored._id;
          delete stored.syncAfter;
          return stored;
        }),
    },
  };
  routes[CONNECTORS] = listAnswer(...connectors.values());
  routes[NEW_MAPPINGS] = listAnswer(
    ...mappings
      .filter((m) => m._id.startsWith('mapping/'))
      .map((mapping) => ({ ...mapping }))
  );
  return routes;
}
