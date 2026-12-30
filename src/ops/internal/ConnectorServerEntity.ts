/**
 * The pure part of the delete of a connector server (`deleteConnectorServer` in ConnectorOps): what the configuration
 * `provisioner.openicf.connectorinfoprovider` holds, what it is without a connector server, and where two copies of it differ.
 * A connector server is an entry of `remoteConnectorClients`, and a server cluster is an entry of `remoteConnectorClientsGroups`,
 * whose `serversList` names its connector servers. They are one document, and a write replaces the whole of it.
 */
import { isDeepStrictEqual } from 'util';
import { cloneDeep } from '../../utils/JsonUtils';

const SERVERS = 'remoteConnectorClients';
const CLUSTERS = 'remoteConnectorClientsGroups';
const CLUSTER_SERVERS = 'serversList';

/** How many fields a message names before it counts the rest. */
const FIELDS_NAMED = 12;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A list of an object, or none when the object has no such list. */
function listOf(entity: unknown, key: string): unknown[] | undefined {
  const value = isObject(entity) ? entity[key] : undefined;
  return Array.isArray(value) ? value : undefined;
}

/** The server clusters of the configuration that have a name. */
function namedClusters(
  entity: unknown
): (Record<string, unknown> & { name: string })[] {
  return (listOf(entity, CLUSTERS) ?? []).filter(
    (cluster): cluster is Record<string, unknown> & { name: string } =>
      isObject(cluster) && typeof cluster.name === 'string'
  );
}

const isServer = (entry: unknown, server: string) =>
  isObject(entry) && entry.name === server;

/**
 * Whether the configuration holds a connector server with the name.
 * @param {unknown} entity the configuration as it was read
 * @param {string} server the exact name of the connector server
 * @returns {boolean} true if an entry of the list of connector servers has the name
 * @throws {Error} if the configuration holds something that is not a list in the place of the list
 */
export function holdsConnectorServer(entity: unknown, server: string): boolean {
  const value = isObject(entity) ? entity[SERVERS] : undefined;
  if (value !== undefined && value !== null && !Array.isArray(value)) {
    throw new Error('The list of connector servers is not a list.');
  }
  return (listOf(entity, SERVERS) ?? []).some((entry) =>
    isServer(entry, server)
  );
}

/**
 * The names of the server clusters that list a connector server, in the order of the configuration, each once.
 * @param {unknown} entity the configuration as it was read
 * @param {string} server the exact name of the connector server
 * @returns {string[]} the names of the server clusters
 */
export function clustersListing(entity: unknown, server: string): string[] {
  const names = namedClusters(entity)
    .filter((cluster) =>
      (listOf(cluster, CLUSTER_SERVERS) ?? []).some((entry) =>
        isServer(entry, server)
      )
    )
    .map((cluster) => cluster.name);
  return [...new Set(names)];
}

/**
 * The configuration without a connector server: every entry of the name leaves the list of connector servers, and the name
 * leaves the list of each of the given server clusters. Everything else is as it was, the order of the keys included.
 * @param {object} entity the configuration as it was read; it is not changed
 * @param {string} server the exact name of the connector server
 * @param {string[]} clusters the names of the server clusters whose list loses the name
 * @returns {object} a copy of the configuration (`entity`), the clusters whose list lost the name (`removedFrom`) and those that
 * list no connector server any more because of it (`emptied`), each in the order of the configuration and each name once
 */
export function removeConnectorServerFromEntity<T extends object>(
  entity: T,
  server: string,
  clusters: string[]
): { entity: T; removedFrom: string[]; emptied: string[] } {
  const copy = cloneDeep(entity) as Record<string, unknown>;
  const servers = listOf(copy, SERVERS);
  if (servers) {
    copy[SERVERS] = servers.filter((entry) => !isServer(entry, server));
  }
  const removedFrom = new Set<string>();
  const emptied = new Set<string>();
  for (const cluster of namedClusters(copy)) {
    if (!clusters.includes(cluster.name)) continue;
    const list = listOf(cluster, CLUSTER_SERVERS) ?? [];
    const kept = list.filter((entry) => !isServer(entry, server));
    if (kept.length === list.length) continue;
    cluster[CLUSTER_SERVERS] = kept;
    removedFrom.add(cluster.name);
    if (kept.length === 0) emptied.add(cluster.name);
  }
  return {
    entity: copy as T,
    removedFrom: [...removedFrom],
    emptied: [...emptied],
  };
}

/**
 * The fields in which a configuration differs from what it should be, as dotted paths. The revision changes with every write and
 * is not compared; the order of the keys does not matter.
 * @param {unknown} expected what it should be
 * @param {unknown} actual what it is
 * @returns {string[]} the paths of the fields that differ
 */
export function differingFields(expected: unknown, actual: unknown): string[] {
  const found: string[] = [];
  const compare = (one: unknown, other: unknown, path: string) => {
    if (isObject(one) && isObject(other)) {
      for (const name of new Set([
        ...Object.keys(one),
        ...Object.keys(other),
      ])) {
        if (path === '' && name === '_rev') continue;
        compare(one[name], other[name], path ? `${path}.${name}` : name);
      }
    } else if (
      !isDeepStrictEqual(cloneDeep(one ?? null), cloneDeep(other ?? null))
    ) {
      found.push(path);
    }
  };
  compare(expected, actual, '');
  return found;
}

/**
 * The fields that differ, for a message: their paths, never their values, at most twelve.
 * @param {string[]} paths the paths
 * @returns {string} one text for a message
 */
export function describeFields(paths: string[]): string {
  const shown = paths.slice(0, FIELDS_NAMED);
  return (
    shown.join(', ') +
    (paths.length > shown.length
      ? `, and ${paths.length - shown.length} more`
      : '')
  );
}
