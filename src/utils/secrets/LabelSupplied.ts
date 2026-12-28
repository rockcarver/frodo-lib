/**
 * The secrets that a secret label supplies in place of a value that an object holds (see `index.ts` of this folder for the whole
 * of the rules). The object names a Secret Label Identifier, AM makes a secret label of it, and where a secret store of the realm
 * maps that label, AM takes the secret of the mapping and ignores the value of the object. A pull then writes no variable for the
 * value, as there is nothing to supply (`ops/internal/SecretLabelSupply.ts` reads the mappings and takes the value out). This file
 * says which values those are. Data and pure questions only: it reads no tenant and no file, and prints nothing.
 */
import { findPulledSecrets, type PulledSecrets } from './PullRule';
import { isObject } from './ReplaceSecrets';

/** A Secret Label Identifier that the platform takes: letters, digits and periods, with no period at either end. */
export const SECRET_LABEL_IDENTIFIER =
  /^[A-Za-z0-9](?:[A-Za-z0-9.]*[A-Za-z0-9])?$/;

/** A value of an object that a secret label supplies where the realm maps the label. */
export type LabelledValue = {
  /** Where the value is, from the root of the object. */
  path: string[];
  /** The secret label that supplies it. */
  label: string;
};

/** What an object holds itself under a member. */
const memberOf = (value: unknown, member: string): unknown =>
  isObject(value) && Object.hasOwn(value, member)
    ? (value as Record<string, unknown>)[member]
    : undefined;

/** What stands at a place of an object, by the members that each object holds itself. */
const valueAt = (data: unknown, path: string[]): unknown =>
  path.reduce<unknown>(memberOf, data);

/** A node of which a label replaces a value: the member of the value, the member of the identifier and the label of it. */
type NodeLabel = {
  value: string;
  identifier: string;
  label: (identifier: string) => string;
};

const nodeLabel = (
  value: string,
  identifier: string,
  family: string,
  end: string
): NodeLabel => ({
  value,
  identifier,
  label: (id) => `am.authentication.nodes.${family}.${id}.${end}`,
});

/** The persistent cookie nodes, which share the member and the label, so that one reads what the other signed. */
const PERSISTENT_COOKIE = nodeLabel(
  'hmacSigningKey',
  'hmacSigningKeySecretLabelIdentifier',
  'persistentcookie',
  'signing'
);

/**
 * The nodes of a journey in which a secret label replaces a value of the node, by their types. The entity reference of AM says
 * for each that the value is ignored where a secret store holds a secret for the label, and requires the value in none of them,
 * so that a node without it can be written. A node of another type keeps its variable.
 */
const NODE_LABELS: ReadonlyMap<string, NodeLabel> = new Map([
  [
    'product-CaptchaNode',
    nodeLabel('secretKey', 'secretLabelIdentifier', 'captcha', 'secret'),
  ],
  [
    'OneTimePasswordSmtpSenderNode',
    nodeLabel('password', 'secretLabelIdentifier', 'otp.mail', 'password'),
  ],
  [
    'OneTimePasswordSmsSenderNode',
    nodeLabel('password', 'secretLabelIdentifier', 'otp.sms', 'password'),
  ],
  ['SetPersistentCookieNode', PERSISTENT_COOKIE],
  ['PersistentCookieDecisionNode', PERSISTENT_COOKIE],
]);

/**
 * Where a role of a SAML2 provider holds its Secret Label Identifier, below its `assertionContent`: the first place in a hosted
 * provider, the second in a remote one.
 */
const PROVIDER_IDENTIFIERS = [
  ['signingAndEncryption', 'secretIdAndAlgorithms', 'secretIdIdentifier'],
  ['secrets', 'secretIdIdentifier'],
];

/**
 * The values of a node of a journey that a secret label replaces and that a pull would write a variable for.
 * @param {unknown} node the node, as the tenant answered it; it is not changed
 * @returns {LabelledValue[]} the values; none for a node of a type in which no label replaces a value, without an identifier that
 * the platform takes, or whose value a pull writes no variable for
 */
export function labelledValuesOfNode(node: unknown): LabelledValue[] {
  // a type that is no text is no key of the map
  const rule = NODE_LABELS.get(
    memberOf(memberOf(node, '_type'), '_id') as string
  );
  if (!rule) return [];
  const identifier = memberOf(node, rule.identifier);
  if (
    typeof identifier !== 'string' ||
    !SECRET_LABEL_IDENTIFIER.test(identifier) ||
    !getsAVariable(node, [rule.value])
  ) {
    return [];
  }
  return [{ path: [rule.value], label: rule.label(identifier) }];
}

/**
 * The passwords of basic authentication of a SAML2 provider that a secret label replaces and that a pull would write a variable
 * for. Each role of a provider has its own password and its own identifier. A role that holds two identifiers that differ has
 * none that can be told.
 * @param {unknown} config the configuration of the provider, as the tenant answered it or as the data of its file; it is not changed
 * @param {boolean} escaped Optional. True when every `${` of the configuration is escaped for a file. Default: false
 * @returns {LabelledValue[]} the passwords, with their places from the root of the configuration
 */
export function labelledValuesOfProvider(
  config: unknown,
  escaped: boolean = false
): LabelledValue[] {
  if (!isObject(config)) return [];
  return Object.keys(config).flatMap((role): LabelledValue[] => {
    const content = valueAt(config, [role, 'assertionContent']);
    const identifiers = PROVIDER_IDENTIFIERS.map((path) =>
      valueAt(content, path)
    ).filter((id) => id !== undefined && id !== null && id !== '');
    const [identifier] = identifiers;
    const path = [role, 'assertionContent', 'basicAuthentication', 'password'];
    if (
      typeof identifier !== 'string' ||
      identifiers.some((other) => other !== identifier) ||
      !SECRET_LABEL_IDENTIFIER.test(identifier) ||
      // AM substitutes no reference to an ESV in a SAML provider, so a reference gets a variable too
      !getsAVariable(config, path, { escaped, esvNotSubstituted: true })
    ) {
      return [];
    }
    const label = `am.applications.federation.entity.providers.saml2.${identifier}.basicauth`;
    return [{ path, label }];
  });
}

/** Whether the rule of a pull for secrets writes a variable for the text at a place of an object. */
function getsAVariable(
  data: unknown,
  path: string[],
  options: { escaped?: boolean; esvNotSubstituted?: boolean } = {}
): boolean {
  const value = valueAt(data, path);
  if (typeof value !== 'string') return false;
  // with `whole`, the rule refuses no object, so there is no answer without places
  const { places } = findPulledSecrets(
    { [path[path.length - 1]]: value },
    { ...options, whole: true }
  ) as Extract<PulledSecrets, { places: unknown }>;
  return places.length > 0;
}
