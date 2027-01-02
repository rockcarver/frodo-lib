/**
 * The names that say that a value is a secret, in this one place (see `index.ts` of this folder for the whole of the rules).
 * Data and the comparison of names only: nothing is imported, so that any module of the library takes a list without a cycle.
 * A name that belongs in a list is added here and nowhere else (`SecretRulesGuard.unit.test.ts` fails on a list of secret
 * names that stands anywhere else).
 *
 * There are two sets. The broad one ({@link SENSITIVE_HEADER_NAMES}, {@link SENSITIVE_FIELD_NAMES} and
 * {@link SECRET_NAME_ENDINGS}) is for what a person reads: curl output, errors, debug output and recordings, where a value
 * that is hidden by mistake does no harm. The narrow one ({@link SECRET_MEMBER_NAMES}) is for what is used again, a file or a
 * result for an AI agent, where a wrong hit changes it. It is shorter; each of its names except `key` is hidden in a request
 * as well, and every one of them, `key` included, in the answer to a failed request.
 */

/**
 * A name as it is compared: in lower case, without hyphens, underscores, dots
 * and blanks, so that `accessToken`, `access-token`, `access_token` and
 * `ACCESS_TOKEN` are one name. This is the one function that the headers, the
 * fields of a body and the view of an error compare names with.
 * @param {string} name a header name, a field name or a key
 * @returns {string} the name to compare
 */
export function normalizeName(name: string): string {
  return String(name)
    .toLowerCase()
    .replace(/[-_.\s]/g, '');
}

/**
 * Header names, in lower case, whose values are credentials. Header names are
 * case-insensitive, so every comparison lowers the name first. The names of the
 * header overrides a caller configured are not listed here: they are user-defined
 * and are added at the call site (see `isSensitiveHeaderName`).
 *
 * frodo-cli keeps a deliberate copy of this list, of the names of the fields of an
 * authorization exchange and of the rules for bearer values, JSON web tokens and
 * the user info of URLs in its `src/utils/McpResultScrub.ts` (`SENSITIVE_HEADER_NAMES`,
 * `EXCHANGE_NAMES`): a change to one of them here is made there too.
 */
export const SENSITIVE_HEADER_NAMES: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-openam-password',
  'x-openidm-password',
  'x-api-key',
  'x-api-secret',
  'api-key',
  'ocp-apim-subscription-key',
  'x-auth-token',
  // AM accepts the session token in a header that is named like the session
  // cookie (logout, session validation); the default name is listed, the name of
  // a deployment is added at the call site with the other user-defined names
  'iplanetdirectorypro',
];

/**
 * Field names, in lower case, whose values are credentials when they appear in a
 * request body: as a JSON property or as a name of a form-encoded body.
 */
export const SENSITIVE_FIELD_NAMES: readonly string[] = [
  'password',
  'userpassword',
  'newpassword',
  'oldpassword',
  'currentpassword',
  'secret',
  'client_secret',
  'clientsecret',
  'assertion',
  'access_token',
  // the registration access token of an OAuth2 client
  'update_access_token',
  'id_token',
  'refresh_token',
  'subject_token',
  'actor_token',
  'tokenid',
  // the session token, sent as the csrf field of the authorization request
  'csrf',
  'accesskey',
  // the state of an authentication flow, sent back with every answer to it
  'authid',
  'code_verifier',
  'valuebase64',
  // the hash salt of an OAuth2 provider, which a write of the provider sends back
  'hashsalt',
  // the other spellings of a credential that a body, a configuration or a form may use
  // the same names written with a separator, which a text is read for as it is written
  'user_password',
  'new_password',
  'old_password',
  'current_password',
  'access_key',
  'token_id',
  'auth_id',
  'token',
  'session_token',
  'api_key',
  'private_key',
  'secret_key',
  'password_hash',
  'passphrase',
  'passwd',
  'pwd',
  'pass',
  'jwt',
  'bearer',
  'credential',
  'credentials',
  // compound names of a secret that does not end in one of the words of `SECRET_NAME_ENDINGS`
  // (the names that end in `token` or `key` stay exact: `nextPageToken` and `sortKey` are no secrets)
  'password_confirm',
  'github_token',
  'gitlab_token',
  'auth_token',
  'api_token',
  'slack_token',
  'bearer_token',
  'secret_access_key',
  'aws_secret_access_key',
  // the other spellings of the repeated password and of the short forms of a password
  'password_confirmation',
  'password_repeat',
  'password_retype',
  'db_pass',
  'root_pass',
  'admin_pass',
  'user_pass',
  // a secret that is a value, a token or a key, by its name
  'secret_value',
  'client_secret_value',
  'password_value',
  'secret_token',
  'api_secret_key',
  'client_secret_key',
  'reset_token',
  'invite_token',
  'verification_token',
  'personal_access_token',
  'oauth_token',
  'csrf_token',
  'authorization_token',
  'signing_key',
  'hmac_key',
  'encryption_key',
  'master_key',
  'private_key_pem',
  'license_key',
  'otp',
  'pin',
  // the names of {@link SECRET_MEMBER_NAMES} that no word of `SECRET_NAME_ENDINGS`
  // and no name above covers
  'shared_key',
  'custom_sensitive_configuration',
  'oauth_refresh_token',
  'admin_api_key',
  'aic_client_private_key',
  'jwt_key',
  'jwt_pem',
  'tools_inventory_url',
  // credentials of a sign-in that are no member of the list above: the one-time grant of the device flow, the hint and the
  // assertion of a client, the session token of another product
  'device_code',
  'id_token_hint',
  'client_assertion',
  'sso_token',
  'amster_private_key',
  // keys and addresses that give access by themselves
  'subscription_key',
  'connection_string',
  // members of nodes that no word of `SECRET_NAME_ENDINGS` and no name above covers
  'onfido_token',
  'service_cert',
  'socure_api_key',
  'websdk_key',
];

/** The names of {@link SECRET_MEMBER_NAMES} that hold a secret whatever their value is. */
export const FIRST_SECRET_MEMBER_NAMES: readonly string[] = [
  'key',
  'secret',
  'password',
  'sharedkey',
  'clientsecret',
  'apikey',
  'accesstoken',
  'bindpassword',
  'keystorepassword',
  'ldappassword',
  'privatekey',
  'token',
];

/**
 * The names of {@link SECRET_MEMBER_NAMES} that were added to the first ones: the confidential properties of connectors, and
 * the passwords of a proxy, a store, a key and a certificate.
 */
export const ADDED_SECRET_MEMBER_NAMES: ReadonlySet<string> = new Set([
  // passwords of a proxy, a store, a key and a certificate
  'proxypassword',
  'httpproxypassword',
  'truststorepassword',
  'alternatekeystorepassword',
  'clientcertpassword',
  'domainconnectpassword',
  'keypassword',
  'passphrase',
  // other confidential properties of connectors
  'credentials',
  'customsensitiveconfiguration',
  'secretkey',
  'secretaccesskey',
  'refreshtoken',
  'authtoken',
  'bearertoken',
  'oauthclientsecret',
  'oauthrefreshtoken',
  'adminapikey',
  'aicclientprivatekey',
  'jwtkey',
  'jwtpem',
  'toolsinventoryurl',
  // the registration access token of an OAuth2 client that registered itself
  'updateaccesstoken',
]);

/**
 * The names of the members that hold a secret, in the form that a name is compared in: lower case, with no `_` and no `-`. So
 * `key`, `Key` and `k_e_y` are one name, and so are `sharedKey`, `shared_key` and `shared-key`. The names are `key`, `secret`,
 * `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`,
 * `privateKey` and `token`; `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`,
 * `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`,
 * `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`,
 * `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem`, `toolsInventoryUrl` and `updateAccessToken` (the registration access
 * token of an OAuth2 client, which a client that registered itself changes itself with). The second group are the names of the
 * confidential properties (guarded strings) of the connectors in the connector reference of the platform, and `keyPassword` and
 * `trustStorePassword`, which hold a secret by what they are called. A certificate is public and is not in the list, although
 * the reference types two of them as confidential (`jwtCert`, `x509certificate`). A name that only holds one of these names
 * (`headerPassword`, `tokenEndpoint`, `privateKeyId`) is not in the list: a member is looked at by its whole name, and never by
 * a part of it.
 */
export const SECRET_MEMBER_NAMES: ReadonlySet<string> = new Set([
  ...FIRST_SECRET_MEMBER_NAMES,
  ...ADDED_SECRET_MEMBER_NAMES,
]);

/**
 * Names that hold a secret in the result of an MCP tool and in an object that a pull writes to a file, besides
 * {@link SECRET_MEMBER_NAMES} and in the same form. A result is read, or written back to the same object where the stored value
 * is kept, so these unambiguous names are hidden there; the file sets of the types whose rule is `replace` write a variable for
 * them. Connectors and remote proxies do not read this list. It holds the names that the platform does not return (a schema
 * marks them as passwords) and the members of nodes that it returns in the clear.
 */
const RESULT_SECRET_MEMBER_NAMES: ReadonlySet<string> = new Set([
  'activevalue',
  'amsterprivatekey',
  'apikeysecret',
  'apisecret',
  'authztoken',
  'basicauthpassword',
  'connectionstring',
  'hmacsecret',
  'hmacsigningkey',
  'idtoken',
  'privatekeypassword',
  'sessiontoken',
  'sharedsecret',
  'smtppassword',
  'subscriptionkey',
  'userpassword',
  'webhooksecret',
  'hmackey',
  // members of nodes that the platform returns in the clear
  'basicauthnpassword',
  'iproovapisecret',
  'iproovoauthpassword',
  'provepassword',
  'signingkey',
  // members that the schema of a node marks as a password
  'adminpassword',
  'apipassword',
  'apitoken',
  'appregistrationclientsecret',
  'onfidotoken',
  'servicecert',
  'socureapikey',
  'userbindpassword',
  'websdkkey',
  // members that the schema of a service marks as a password: the key stores that the device settings are encrypted with
  ...[
    'authenticatoroathdevicesettings',
    'authenticatorpushdevicesettings',
    'authenticatorwebauthndevicesettings',
    'devicebindingsettings',
    'deviceidsettings',
    'deviceprofilessettings',
    'pingonerecognizedevicesettings',
  ].flatMap((settings) => [
    `${settings}encryptionkeystorepassword`,
    `${settings}encryptionkeystoreprivatekeypassword`,
  ]),
]);

/**
 * The ends of compound names of a key that is a secret, beside {@link SECRET_NAME_ENDINGS}, in the form that
 * {@link normalizeName} writes: `dvAPIKey`, `signingPrivateKey`, `awsSecretKey`, `awsSecretAccessKey`. The end `key` alone says
 * nothing.
 */
const KEY_ENDINGS: readonly string[] = [
  'apikey',
  'privatekey',
  'secretkey',
  'secretaccesskey',
];

/** A text that is a flag, as some settings are written. */
const FLAG_TEXT = /^(true|false)$/i;

/**
 * Whether a value is one that a compound name of a secret can hold: a text that is no flag, a list of such texts, or the wrapper
 * that AM puts around one (`{ inherited, value }`). A number, a flag or an object under such a name is a setting.
 */
function holdsTexts(value: unknown): boolean {
  if (typeof value === 'string') return !FLAG_TEXT.test(value);
  if (Array.isArray(value)) {
    return value.every((entry) => typeof entry === 'string');
  }
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.hasOwn(value, 'value') &&
    Object.keys(value).every(
      (name) => name === 'inherited' || name === 'value'
    ) &&
    holdsTexts((value as { value: unknown }).value)
  );
}

/**
 * Whether the name of a member says that it holds a secret, besides the names of {@link SECRET_MEMBER_NAMES}: it is one of
 * {@link RESULT_SECRET_MEMBER_NAMES}, in any case, with or without `_` and `-`, or it ends in one of the words of
 * {@link SECRET_NAME_ENDINGS}, also numbered (`dbPassword`, `ssl.keystore.password`, `signingSecret`, `password2`), or in the
 * name of a key that is a secret (`dvAPIKey`, `signingPrivateKey`), and holds a text (see `holdsTexts`). An object called `id_token` is what a request for claims asks of an ID token, and no token; a
 * `signingKey` that holds the name of an ESV (`esv....`) names the key and does not hold it.
 * @param {string} name the name of the member
 * @param {unknown} value the value of the member; an empty text to ask about the name alone
 * @returns {boolean} true if the value is a secret by that name
 */
export function isResultSecretName(name: string, value: unknown): boolean {
  const compared = name.toLowerCase().replace(/[_-]/g, '');
  if (!RESULT_SECRET_MEMBER_NAMES.has(compared)) {
    const word = normalizeName(name);
    return (
      ([...SECRET_NAME_ENDINGS, ...KEY_ENDINGS].some((ending) =>
        word.endsWith(ending)
      ) ||
        NUMBERED_SECRET_NAME.test(word)) &&
      holdsTexts(value)
    );
  }
  if (compared === 'idtoken') {
    return value === null || typeof value !== 'object';
  }
  if (compared === 'signingkey') {
    return !(typeof value === 'string' && value.startsWith('esv.'));
  }
  return true;
}

/**
 * The words that a name of a secret may end in, in the form that {@link normalizeName} writes:
 * `dbPassword`, `DB_PASSWORD`, `PGPASSWORD`, `webhookSecret`, `apiPassphrase`, `bindCredentials`
 * and `smtp.password` are names of a secret. The other names are compared exactly (with the
 * compound names that are listed above), so that `nextPageToken` and `sortKey` stay visible. The
 * names are matched by a list and an ending rule: they are not exhaustive.
 */
export const SECRET_NAME_ENDINGS: readonly string[] = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'passphrase',
  'credentials',
];

/** The signature of a shared access link: a parameter of a URL or a form only, as a member it names other things. */
export const SECRET_PARAMETERS: ReadonlySet<string> = new Set(['sig', 'sas']);

/**
 * Names that are sensitive only in a form-encoded body (and in the query of a
 * URL): the authorization code of the code grant, and {@link SECRET_PARAMETERS}.
 * As a JSON property `code` is too common a name (a country code, a status code)
 * to hide.
 */
export const SENSITIVE_FORM_FIELD_NAMES: readonly string[] = [
  'code',
  ...SECRET_PARAMETERS,
];

/** `password1`, `secret2`: a numbered one of several. */
export const NUMBERED_SECRET_NAME = /(password|passwd|pwd|secret)[0-9]+$/;

/**
 * The one-time authorization code, spent or not. In a recording it is hidden where a URL is one that a sign-in redirects to
 * (also a URL that another one carries percent-encoded), and in a posted form: elsewhere `code` names other things.
 */
export const CODE_PARAMETER: ReadonlySet<string> = new Set(['code']);

/** The request headers that the library sets and that hold no secret, as {@link normalizeName} writes them. */
export const PLAIN_REQUEST_HEADERS: ReadonlySet<string> = new Set(
  [
    'accept',
    'accept-api-version',
    'accept-encoding',
    'accept-language',
    'cache-control',
    'connection',
    'content-encoding',
    'content-length',
    'content-type',
    'expect',
    'host',
    'if-match',
    'if-none-match',
    'origin',
    'referer',
    'transfer-encoding',
    'user-agent',
    'x-forgerock-transactionid',
    // a name, and record mode replaces it
    'x-openam-username',
    'x-requested-with',
    'x-xsrf-header',
  ].map(normalizeName)
);

/** The headers, in lower case, whose value is a list of cookies. */
export const COOKIE_HEADERS: ReadonlySet<string> = new Set([
  'cookie',
  'set-cookie',
]);

/** The header, in lower case, that a request sends its cookies in. */
export const REQUEST_COOKIE_HEADER = 'cookie';

/** The headers, in lower case, whose value is a scheme and a credential. */
export const AUTHORIZATION_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
]);

/** {@link COOKIE_HEADERS} as {@link normalizeName} writes them. */
export const NORMALIZED_COOKIE_HEADERS: ReadonlySet<string> = new Set(
  [...COOKIE_HEADERS].map(normalizeName)
);

/** {@link AUTHORIZATION_HEADERS} as {@link normalizeName} writes them. */
export const NORMALIZED_AUTHORIZATION_HEADERS: ReadonlySet<string> = new Set(
  [...AUTHORIZATION_HEADERS].map(normalizeName)
);

/**
 * Whether a name ends in the word password, however its words are separated: the value of such a header of a request is a
 * password, which counts whatever its length.
 * @param {string} name the name
 * @returns {boolean} true if it does
 */
export function endsInPassword(name: string): boolean {
  return normalizeName(name).endsWith('password');
}

/** A header of a setting whose name says that it holds a credential. */
export const SECRET_HEADER_WORD =
  /token|secret|key|auth|password|cookie|credential/i;

/**
 * Whether the name of a header of a setting says that its value is a credential, by the words that the views of errors and the
 * recorder hide ({@link SECRET_HEADER_WORD}), but for the headers that the library sets itself and that hold none. It is the
 * test for the headers that an object keeps by their names: there a word such as `key` or `token` says a credential.
 * @param {string} name the name of the header
 * @returns {boolean} true if it does
 */
export function isSettingSecretHeader(name: string): boolean {
  return (
    SECRET_HEADER_WORD.test(name) &&
    !PLAIN_REQUEST_HEADERS.has(normalizeName(name))
  );
}

/** Headers, as {@link normalizeName} writes their names, whose value is a token or a password. */
export const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxyauthorization',
  'xopenampassword',
  'xopenidmpassword',
  'xauthtoken',
  'iplanetdirectorypro',
]);

/** The environment variables that hold Frodo's own credentials (see `utils/CredentialVariables.ts`). */
export const CREDENTIAL_VARIABLES: ReadonlySet<string> = new Set([
  // the service account key and the passwords
  'FRODO_SA_JWK',
  'FRODO_PASSWORD',
  'FRODO_NEW_PASSWORD',
  // the Amster key and its passphrase
  'FRODO_AMSTER_PRIVATE_KEY',
  'FRODO_AMSTER_PASSPHRASE',
  // the key that the saved connections and tokens are encrypted with
  'FRODO_MASTER_KEY',
  // the key that the secrets of an export are encrypted with, when the caller sets one
  'FRODO_EXPORT_KEY',
  // the log API key
  'FRODO_LOG_KEY',
  'FRODO_LOG_SECRET',
  // the client secret of a PingOne platform connection (experimental, see core 0019); the environment ID, the region
  // and the client ID (FRODO_PINGONE_ENV_ID, FRODO_PINGONE_REGION, FRODO_PINGONE_CLIENT_ID) are not credentials, like
  // FRODO_SA_ID and FRODO_LOGIN_CLIENT_ID above
  'FRODO_PINGONE_CLIENT_SECRET',
  // headers that a gateway in front of the tenant may ask for
  'FRODO_AUTHENTICATION_HEADER_OVERRIDES',
  'FRODO_CONFIGURATION_HEADER_OVERRIDES',
  // the token of the MCP server over HTTP
  'FRODO_MCP_AUTH_TOKEN',
  // the token of the release pipeline
  'FRODO_CI_PAT',
]);

/**
 * The environment variables in which CI systems, cloud providers and package registries hand a program its own
 * credentials. Like Frodo's own, a name that a file holds never takes their value from the environment of the process
 * (see `utils/CredentialVariables.ts`). The names are exact, with no prefix or ending, so that a variable that a
 * pipeline names itself is not caught: a name goes in here when a platform or its own tools define it.
 */
export const PLATFORM_CREDENTIAL_VARIABLES: ReadonlySet<string> = new Set([
  // GitHub and GitHub Actions
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'GITHUB_PAT',
  'HOMEBREW_GITHUB_API_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  // GitLab CI (the repository URL holds the token of the job)
  'CI_JOB_TOKEN',
  'CI_JOB_JWT',
  'CI_JOB_JWT_V1',
  'CI_JOB_JWT_V2',
  'CI_REPOSITORY_URL',
  'CI_REGISTRY_PASSWORD',
  'CI_DEPLOY_PASSWORD',
  'CI_DEPENDENCY_PROXY_PASSWORD',
  'GITLAB_TOKEN',
  'GITLAB_PRIVATE_TOKEN',
  'GITLAB_ACCESS_TOKEN',
  // AWS
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_SECURITY_TOKEN',
  'AWS_ACCESS_KEY',
  'AWS_SECRET_KEY',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  // Azure and Azure Pipelines
  'AZURE_CLIENT_SECRET',
  'AZURE_CLIENT_CERTIFICATE_PASSWORD',
  'AZURE_PASSWORD',
  'AZURE_CREDENTIALS',
  'AZURE_STORAGE_KEY',
  'AZURE_STORAGE_SAS_TOKEN',
  'AZURE_STORAGE_CONNECTION_STRING',
  'AZURE_DEVOPS_EXT_PAT',
  'ARM_CLIENT_SECRET',
  'ARM_CLIENT_CERTIFICATE_PASSWORD',
  'ARM_ACCESS_KEY',
  'ARM_SAS_TOKEN',
  'SYSTEM_ACCESSTOKEN',
  // Google Cloud and Firebase
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CREDENTIALS',
  'GOOGLE_CLOUD_KEYFILE_JSON',
  'GCLOUD_KEYFILE_JSON',
  'GCLOUD_SERVICE_KEY',
  'GCP_SA_KEY',
  'GCP_SERVICE_ACCOUNT_KEY',
  'GOOGLE_OAUTH_ACCESS_TOKEN',
  'CLOUDSDK_AUTH_ACCESS_TOKEN',
  'GOOGLE_API_KEY',
  'FIREBASE_TOKEN',
  // package and container registries
  'NPM_TOKEN',
  'NPM_AUTH_TOKEN',
  'NODE_AUTH_TOKEN',
  'NPM_CONFIG__AUTH',
  'NPM_CONFIG__AUTHTOKEN',
  'NPM_CONFIG__PASSWORD',
  'YARN_NPM_AUTH_TOKEN',
  'PYPI_TOKEN',
  'TWINE_PASSWORD',
  'DOCKER_PASSWORD',
  'DOCKER_AUTH_CONFIG',
  'DOCKERHUB_TOKEN',
  'DOCKERHUB_PASSWORD',
  // other CI systems, clouds and deployment tools
  'CIRCLE_TOKEN',
  'CIRCLE_OIDC_TOKEN',
  'CIRCLE_OIDC_TOKEN_V2',
  'BITBUCKET_TOKEN',
  'BITBUCKET_APP_PASSWORD',
  'BITBUCKET_STEP_OIDC_TOKEN',
  'BUILDKITE_AGENT_ACCESS_TOKEN',
  'TF_TOKEN_APP_TERRAFORM_IO',
  'TFE_TOKEN',
  'ATLAS_TOKEN',
  'VAULT_TOKEN',
  'DIGITALOCEAN_ACCESS_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_API_KEY',
  'HEROKU_API_KEY',
  'VERCEL_TOKEN',
  'NETLIFY_AUTH_TOKEN',
  'SONAR_TOKEN',
  'CODECOV_TOKEN',
  'SSH_PRIVATE_KEY',
]);

/** A method of the library whose name says that it deals with a secret: it gets the risk `critical` as a capability. */
export const SECRET_METHOD_NAME =
  /secret|password|token|credential|serviceAccount|apiKey|privateKey/i;

// The names that the digests of a security baseline are made with (`ops/security/ReadHash.ts`). A digest is compared with
// the one of an earlier scan, so these lists never change: a name that is added to a list above does not go in here.

/** The names of fields of a request that are left out of a digest, as {@link normalizeName} writes them. */
const BASELINE_FIELD_NAMES: ReadonlySet<string> = new Set(
  (
    'accesskey accesstoken actortoken adminapikey adminpass aicclientprivatekey apikey ' +
    'apisecretkey apitoken assertion authid authorizationtoken authtoken awssecretaccesskey ' +
    'bearer bearertoken clientsecret clientsecretkey clientsecretvalue codeverifier credential ' +
    'credentials csrf csrftoken currentpassword customsensitiveconfiguration dbpass ' +
    'encryptionkey githubtoken gitlabtoken hmackey idtoken invitetoken jwt jwtkey jwtpem ' +
    'licensekey masterkey newpassword oauthrefreshtoken oauthtoken oldpassword otp pass ' +
    'passphrase passwd password passwordconfirm passwordconfirmation passwordhash ' +
    'passwordrepeat passwordretype passwordvalue personalaccesstoken pin privatekey ' +
    'privatekeypem pwd refreshtoken resettoken rootpass secret secretaccesskey secretkey ' +
    'secrettoken secretvalue sessiontoken sharedkey signingkey slacktoken subjecttoken token ' +
    'tokenid toolsinventoryurl userpass userpassword valuebase64 verificationtoken'
  ).split(' ')
);

/** The names of headers that are left out of a digest and are no field, as {@link normalizeName} writes them. */
const BASELINE_HEADER_NAMES: ReadonlySet<string> = new Set(
  (
    'authorization cookie iplanetdirectorypro ocpapimsubscriptionkey proxyauthorization ' +
    'setcookie xapikey xapisecret xauthtoken xopenampassword xopenidmpassword'
  ).split(' ')
);

/** The endings of a name that is left out of a digest. */
const BASELINE_NAME_ENDINGS: readonly string[] = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'passphrase',
  'credentials',
];

/** The names of members that are left out of a digest: lower case, with no `_` and no `-`. */
const BASELINE_MEMBER_NAMES: ReadonlySet<string> = new Set(
  (
    'accesstoken adminapikey aicclientprivatekey alternatekeystorepassword apikey authtoken ' +
    'bearertoken bindpassword clientcertpassword clientsecret credentials ' +
    'customsensitiveconfiguration domainconnectpassword httpproxypassword jwtkey jwtpem key ' +
    'keypassword keystorepassword ldappassword oauthclientsecret oauthrefreshtoken passphrase ' +
    'password privatekey proxypassword refreshtoken secret secretaccesskey secretkey sharedkey ' +
    'token toolsinventoryurl truststorepassword'
  ).split(' ')
);

/** The members of a node that hold a secret and that the rules for names do not cover: the signing key of the persistent cookie nodes. */
const BASELINE_NODE_MEMBERS: ReadonlySet<string> = new Set(['hmacsigningkey']);

/** Whether a name ends in a word of a secret, or is in a list of fields, as the digests were first made. */
function isBaselineField(key: string): boolean {
  return (
    BASELINE_FIELD_NAMES.has(key) ||
    BASELINE_NAME_ENDINGS.some((ending) => key.endsWith(ending))
  );
}

/**
 * Whether the name of a member of a configuration is that of a secret for a digest: an encrypted attribute (`-encrypted`, which
 * a write of a node leaves out), a name of a field or a header of a request, a member name, or a member of a node.
 * @param {string} name the name of the member
 * @returns {boolean} true if a digest leaves the value out
 */
export function isBaselineSecretName(name: string): boolean {
  const key = normalizeName(name);
  return (
    name.includes('-encrypted') ||
    isBaselineField(key) ||
    BASELINE_HEADER_NAMES.has(key) ||
    BASELINE_MEMBER_NAMES.has(name.toLowerCase().replace(/[_-]/g, '')) ||
    BASELINE_NODE_MEMBERS.has(key)
  );
}

/**
 * Whether the value of a parameter of a URL is left out of a digest.
 * @param {string} name the name of the parameter, in lower case
 * @returns {boolean} true if it is
 */
export function isBaselineSecretParameter(name: string): boolean {
  return isBaselineField(normalizeName(name)) || name === 'code';
}
