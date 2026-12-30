/**
 * The shapes that say that a value is a secret, or that it is not one, in this one place (see `index.ts` of this folder). Data
 * only: it imports the names and nothing else, so any module of the library takes an expression without a cycle. Every
 * expression is linear in the length of the text it reads.
 */

import {
  SECRET_NAME_ENDINGS,
  SENSITIVE_FIELD_NAMES,
  SENSITIVE_HEADER_NAMES,
} from './SecretNames';

// What stands for a value that is filled in later, which is no secret.

/**
 * What a secret may be when it is a text and is left as it is in a file: a reference to an ESV or to a property of the server,
 * `&{`, a name of one or more letters, digits, dots, hyphens and underscores, and `}`, and nothing else. A reference with a
 * default (`&{name|default}`) is not one, because the default is a value in the clear.
 */
export const SECRET_REFERENCE = /^&\{[A-Za-z0-9._-]+\}$/;

/**
 * A text that is one placeholder that a push fills, `${` any name `}`, and nothing else. In the data of a file, where every `${`
 * of the tenant is escaped, such a text is one that the pull or an override of the caller put there, whatever its name is.
 */
export const OWN_PLACEHOLDER = /^\$\{[^}\r\n\u2028\u2029]+\}$/;

/**
 * A text that names an ESV, `&{esv.name}`, as a whole or as a part of it. In a type in whose objects the platform substitutes no
 * reference (see `esvNotSubstituted` of `ConfigTypeDescriptor`), such a text is a value and no reference.
 */
export const NAMES_AN_ESV = /&\{\s*esv\./i;

/** A value that is only the name of a value that is filled in later, `&{esv.name}` or `${NAME}`. */
export const WHOLE_REFERENCE = /^[&$]\{[A-Za-z0-9._-]+\}$/;

/** What stands for a value that is filled in later (`&{esv.name}`, `${NAME}`, `{password}`): no value. */
export const BRACED_PLACEHOLDER = /^[&$]?\{[^{}]*\}$/;

/** A value that is filled in later, with or without the scheme of a header: `&{esv.name}`, `Bearer ${token}`. */
export const HEADER_PLACEHOLDER =
  /^(?:(?:bearer|basic|token)\s+)?[&$]\{[^{}]*\}$/i;

/**
 * A value of a header that is filled in later, with its scheme: `Bearer ${token}`, `Basic &{esv.name}`. It holds no secret. A
 * reference with a default is none, because the default is a value in the clear.
 */
export const SCHEME_AND_REFERENCE =
  /^(?:bearer|basic|digest|token) +[&$]\{[A-Za-z0-9._-]+\}$/i;

/** A value that only says that something is there, or that it was replaced already: it holds nothing. */
export const PRESENCE_MARKER = /^(?:<present>|\[present\]|<redacted>)$/;

// Credentials in a text, by their name and by their shape.

/** Schemes of the `Authorization` header that are not secret and stay visible. */
export const PRINTED_AUTHORIZATION_SCHEME =
  /^(bearer|basic|digest|negotiate|ntlm|dpop|token)\s+\S/i;

/** Escapes a name for use in a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The names whose value is sensitive when it follows `name: ` or `name=`: the
 * sensitive body fields and header names of `SecretNames.ts`, the one place that
 * lists them.
 */
export const NAMES_IN_TEXT = [
  ...new Set(
    [...SENSITIVE_FIELD_NAMES, ...SENSITIVE_HEADER_NAMES].flatMap((name) => [
      name,
      // the spellings that `normalizeName` reads as the same name: `access_token`, `access-token`, `accessToken`
      name.replace(/[-_.]/g, ''),
      name.replace(/[-.]/g, '_'),
      name.replace(/[_.]/g, '-'),
    ])
  ),
]
  .sort((left, right) => right.length - left.length)
  .map(escapeRegExp)
  .join('|');

/**
 * Where a name of a text may start: not in a word or after a hyphen, or after the escape
 * of a line break or a tab (`\n`, `\r`, `\t`) that a text holds when it was written as a
 * string (`line one\npassword=...`).
 */
export const NAME_START = '(?:(?<![\\w-])|(?<=\\\\[nrt]))';

/**
 * A name of a secret as a text writes it: a word that ends in one of the words of
 * {@link SECRET_NAME_ENDINGS} (`DB_PASSWORD`, `PGPASSWORD`, `webhookSecret`, `--password`),
 * or one of the names of the lists (with the hyphens of a flag in front). The part in front of the ending is one word (letters,
 * digits, `_` and `-`, so that a dot ends it), which keeps the expression linear.
 */
export const NAME_IN_TEXT = `(?:[A-Za-z0-9_-]*?(?:${SECRET_NAME_ENDINGS.map(escapeRegExp).join('|')})[0-9]*|-{0,2}(?:${NAMES_IN_TEXT}))`;

/**
 * `name: value`, `name=value` and `"name":"value"` for a sensitive name, also as
 * a JSON text inside a string writes it (`\"name\":\"value\"`), `user[name]=value`, `user[name][confirm]=value` and `name[0]=value`. A value in quotes
 * may hold an escaped quote, and may not be closed: a text that was cut ends in
 * the middle of it. The loops are unrolled (`a*(?:b a*)*`), so that a value of
 * many megabytes does not run the stack of the engine out.
 */
export const NAMED_VALUE = new RegExp(
  `${NAME_START}(${NAME_IN_TEXT})(\\\\?["']?(?:\\]|\\[[\\w-]{0,16}\\])*\\s*(?:=>|[:=])\\s*)(?:(?:bearer|basic|digest|negotiate|ntlm|dpop|token)\\s+)?("[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|'[^'\\\\]*(?:\\\\[\\s\\S][^'\\\\]*)*'?|\\\\"[^"\\\\]*(?:\\\\(?!")[^"\\\\]*)*(?:\\\\")?|[^\\s"'&,;}\\])]+)`,
  'gi'
);

/**
 * A command line flag that names a secret and is followed by its value after blanks
 * (`--password S`, `--client-secret "a b"`). The value does not start with a hyphen (it is no
 * flag). `-p S` and `-pS` are not read: a single letter after one hyphen is too common to be
 * the name of a secret.
 */
export const FLAG_VALUE = new RegExp(
  `${NAME_START}(--${NAME_IN_TEXT})([ \\t]+)(?!-)("[^"]*"?|'[^']*'?|[^\\s"']+)`,
  'gi'
);

/**
 * A string in quotes as a text writes it, as a JSON text inside a string writes it
 * (`\"..\"`), and one that is not closed (the text was cut): the quote, what is in it
 * (an escape is one unit), the quote if there is one. The loops are unrolled, so that
 * a string of many megabytes does not run the stack of the engine out.
 */
export const QUOTED_VALUE =
  '"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|\'[^\'\\\\]*(?:\\\\[\\s\\S][^\'\\\\]*)*\'?|\\\\"[^"\\\\]*(?:\\\\(?!")[^"\\\\]*)*(?:\\\\")?';

/**
 * The input of a callback of an authentication journey: `"name":"IDToken2","value":"..."`,
 * also as a JSON text inside a string writes it. A text that holds one and is too long
 * to be read as structure (see `MAX_STRUCTURED_TEXT` of the view) is still written with
 * the value replaced. A user name that is the answer to a name callback is replaced as well.
 */
export const CALLBACK_INPUT = new RegExp(
  `(IDToken\\d+(?:\\\\?["'])?\\s*,\\s*\\\\?["']?value(?:\\\\?["'])?\\s*:\\s*)(${QUOTED_VALUE})`,
  'gi'
);

/** A text that has a password callback in it, of any journey (`PasswordCallback`, `ValidatedCreatePasswordCallback`). */
export const PASSWORD_CALLBACK = /passwordcallback/i;

/**
 * Every `"value"` of a text that has a password callback in it. The answer to the
 * callback is the `value` of an input, whatever the input is called, whichever comes
 * first, and whatever stands between: the structure of a text that is read as
 * structure says so, a text that is only written (too long, or the head of one) has
 * no structure to read, so every `"value"` that it holds is replaced (the prompt of
 * the callback too, which is no secret and does no harm).
 */
export const CALLBACK_VALUE = new RegExp(
  `(\\\\?["']value\\\\?["']\\s*:\\s*)(${QUOTED_VALUE})`,
  'gi'
);

/** A bearer value wherever it appears. */
export const BEARER_VALUE =
  /\b(bearer)\s+[A-Za-z0-9\-._~+/]{8}[A-Za-z0-9\-._~+/]*=*/gi;

/** `Basic` and a base64 text: replaced when the text decodes to a user name and a password (see `redactCredentials`). */
export const BASIC_VALUE = /\b(basic)\s+([A-Za-z0-9+/]{8,}={0,2})/gi;

/** A PEM private key, up to its end line or the end of the text. */
export const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/** The shortest part, from `eyJ` on, that is the header of a JSON web token. */
export const MIN_TOKEN_HEADER_LENGTH = 'eyJ'.length + 4;

/** The shortest part that can be the payload of a JSON web token. */
export const MIN_TOKEN_PART_LENGTH = 4;

/** A run of the characters that a JSON web token is made of, dots included. */
export const TOKEN_RUN = /[A-Za-z0-9_.-]+/g;

/** The begin line and the end line of a PEM private key. */
export const PRIVATE_KEY_BEGIN = /-----BEGIN [A-Z ]{0,32}PRIVATE KEY-----/g;
export const PRIVATE_KEY_END = /-----END [A-Z ]{0,32}PRIVATE KEY-----/g;

/**
 * One thing that may stand between the begin line and the key: blanks, a line
 * break written as `\n`, or a header of an encrypted key with its value. They are
 * read one after the other and none is read again, so that no text takes more
 * than its length.
 */
export const BEFORE_THE_KEY =
  /\s+|\\[rn]|(?:Proc-Type|DEK-Info):[ \t]*[A-Za-z0-9,-]*/y;

/** The start of the key itself. */
export const KEY_CONTENT = /[A-Za-z0-9+/]{16}/y;

/**
 * The start of a parameter of a URL that stands, percent-encoded, inside another URL or text: `goto=%2Fcb%3Fcode%3Dx`, also
 * encoded again (`%253Fcode%253Dx`, up to four times). The first group is what the encoding was repeated with (`25` for each
 * time after the first), the second one the name; the value follows.
 */
export const ENCODED_PARAMETER =
  /%((?:25){0,3})(?:3F|26|23)([A-Za-z0-9_.-]{1,64})(?:%\1(?:3D)|=)/gi;

/**
 * Where the value of an {@link ENCODED_PARAMETER} ends, by how often the encoding was repeated: at a `&` or a `#` that is
 * encoded as often or less often, and at what ends a URL in a text.
 */
export const ENCODED_VALUE_END: readonly RegExp[] = [0, 1, 2, 3].map(
  (times) => new RegExp(`[&#\\s"'<>\\\\]|%(?:25){0,${times}}(?:26|23)`, 'gi')
);

/** A replaced value and the text that follows it up to a blank, a quote or an angle bracket. */
export const UNBROKEN_AFTER_REDACTED = /(<redacted>)([^\s"'<>]+)/g;

/** A parameter after the first one of a URL: the separator, the name and `=`, then the value. */
export const LATER_PARAMETER = /([?&#]([^=&#?]{1,64})=)[^&#)\]\\]+/g;

/** The password of the user info of a URL, wherever the URL stands in a text. */
export const URL_PASSWORD =
  /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/?#:@'"<>]{0,256}:)([^\s/?#@'"<>]{1,256})@/gi;

// A callback of an authentication journey.

/** The type of a callback that asks for a password. */
export const PASSWORD_CALLBACK_TYPE = /passwordcallback$/i;

/** The name of an input of a callback, whose value is the answer. */
export const CALLBACK_INPUT_NAME = /^idtoken\d+$/i;

// Names in markup.

/**
 * An XML element or an HTML field that holds a credential: `<password>`, `<dbPassword>`,
 * `<input type="password">`. The names of the elements are read as the names of a text: a word
 * that ends in a word of a secret, or one of the other names.
 */
export const MARKUP_SECRET = new RegExp(
  `<\\s*(?:[\\w:.-]*?(?:${SECRET_NAME_ENDINGS.join('|')})|pass|passphrase|api_?key|(?:access_?|refresh_?|id_?)token|token|credentials?)(?=[\\s/>])|\\btype\\s*=\\s*["']?password\\b`,
  'i'
);

/** A name whose value is a set of credentials, whatever its members are called: `credential`, `credentials`. */
export const CREDENTIALS_NAME = /credentials?$/;

// What a recording needs besides the rules above.

// An AM session value, as it is or percent-encoded: a first part, then `.*`,
// then a part that starts with `AAJTSQ`, up to the closing `*`. The lookbehind
// lets a match start only at the start of a run of characters: without it every
// position of a long run is tried again, which takes minutes on a large body.
export const SESSION_VALUE =
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.(?:\*|%2A)AAJTSQ(?:[A-Za-z0-9+/=_.-]|%(?!2A)[0-9A-F]{2})*(?:\*|%2A)?/gi;

// a bearer value written into a text, for one into a script
export const BEARER_IN_TEXT = /\b(bearer)[ \t]+[A-Za-z0-9._~+/=-]{16,}/gi;

// a parameter of a URL, of its fragment or of a form
export const PARAMETER = /(^|[?&#])([A-Za-z0-9_.%-]{1,64})=([^&#\s"'<>\\]+)/g;

/** What stands where a value was, or is filled in later, in a recording: no value. */
export const RECORDED_PLACEHOLDER =
  /^(|true|false|null|redacted|<[^<>]*>|[&$]?\{[^{}]*\})$/i;

/** The value of an `Authorization` header that the recorder has written. */
export const AUTHORIZATION_PLACEHOLDER =
  /^(?:(?:bearer|basic|digest|dpop|token) )?<[^<>]*>$/i;

/** A scheme of an `Authorization` value that a recording keeps. */
export const RECORDED_AUTHORIZATION_SCHEME =
  /^(bearer|basic|digest|dpop|token)[ \t]+\S/i;

// the start and the end of a PEM private key
export const PEM_BEGIN = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/g;

export const PEM_END = '-----END ';

// a PEM file in base64 (a count and then a `*`: `{40,}` runs the engine out of stack on a run of some megabytes)
export const PEM_IN_BASE64 =
  /LS0tLS1CRUdJTi[A-Za-z0-9+/]{40}[A-Za-z0-9+/]*={0,2}/g;

export const EMPTY_PEM_KEY =
  /^\s*-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^A-Za-z0-9+/]*-----END [A-Z ]{0,30}PRIVATE KEY-----\s*$/;

// The private members of a JSON web key in a text (`replaceKeyMembersInText` of `KeySets.ts`). The quotes may be those of a
// JSON text that stands in a string, with backslashes before them.

// a member that is private by its name, `priv` of a post-quantum key (`kty` `AKP`) included
export const JWK_MEMBER_IN_TEXT =
  /(["'](?:d|p|q|dp|dq|qi|priv)\\*["'][ \t]*:[ \t]*\\*["'])[A-Za-z0-9_-]{40}[A-Za-z0-9_-]*/g;

// `k` and `oth` are names of other things too: they are read only beside the type of the key that they belong to
export const OCT_KEY_TYPE_IN_TEXT =
  /["']kty\\*["'][ \t]*:[ \t]*\\*["']oct\\*["']/;
export const RSA_KEY_TYPE_IN_TEXT =
  /["']kty\\*["'][ \t]*:[ \t]*\\*["']RSA\\*["']/;

// a brace, kept as a part of its own when a text is split at it: between two braces stand the members of one key. A split at
// one character has no run to read: `[^{}]+` over some megabytes ran the engine out of stack (Node.js 26 on Linux)
export const BRACE_IN_TEXT = /([{}])/;

// the key of a symmetric key
export const SYMMETRIC_MEMBER_IN_TEXT =
  /(["']k\\*["'][ \t]*:[ \t]*\\*["'])[A-Za-z0-9_+/=-]{16}[A-Za-z0-9_+/=-]*/g;

// the list of the other primes of an RSA key, up to its end, and a member of one of them: the prime, exponent and coefficient
export const OTHER_PRIMES_IN_TEXT = /(["']oth\\*["'][ \t]*:[ \t]*\[)([^\]]*)/g;
export const OTHER_PRIME_MEMBER_IN_TEXT =
  /(["'][rdt]\\*["'][ \t]*:[ \t]*\\*["'])[A-Za-z0-9_+/=-]{16}[A-Za-z0-9_+/=-]*/g;

// What the recorder writes in a body before the rules above read it (`utils/PollyUtils.ts`).

/** The bearer value of an `Authorization` header. */
export const BEARER_HEADER_VALUE = /Bearer .+/;

/** An assertion of a posted form. */
export const FORM_ASSERTION = /assertion=.+?&/;

/** A variable of a script that holds a secret or an account: `var clientSecret = "..."`. */
export const SCRIPT_SECRET_VARIABLE =
  /(var .*?(?:Sid|sid|Secret|secret|PhoneNumberFrom) = (?:"|'))(.*?)((?:"|'))/g;

/** A text that can be base64 as a whole. */
export const BASE64_TEXT = /^[A-Za-z0-9+/\r\n]+={0,2}$/;

// What a report on the security of a tenant masks in a text.

/**
 * `name=value` of a secret, as an address, a form or a line of a setting writes it. A `name: value` is not read: a report
 * shows names that people typed, and `Reset Password: Journey` holds no secret. What of the value is filled in later, or
 * is masked already, is decided by whoever replaces it.
 */
export const REPORT_NAMED_SECRET = new RegExp(
  `${NAME_START}(${NAME_IN_TEXT}=)("[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|'[^'\\\\]*(?:\\\\[\\s\\S][^'\\\\]*)*'?|(?:&\\{[^{}\\s"']*\\}|[^\\s"'&,;\\]\\)<>#])+)`,
  'gi'
);

/** A whole value that is an address: a scheme, two slashes and more. */
export const ABSOLUTE_URL = /^\s*[a-z][a-z0-9+.-]*:\/\/\S/i;

/** A whole value that is an address with user information in front of its host, with a scheme or only with two slashes. */
export const URL_WITH_USER_INFO =
  /^\s*(?:[a-z][a-z0-9+.-]{0,31}:){0,4}\/\/([^\s/?#'"<>]*)@/i;

/** User information that is filled in later and holds nothing: references only. */
export const REFERENCE_USER_INFO = /^(?:[&$]\{[A-Za-z0-9._-]+\}:?)+$/;

/** A quoted member of a JSON text whose name is that of a secret, with its quoted value, also as a text in a string writes it. */
export const REPORT_QUOTED_SECRET = new RegExp(
  `(\\\\?["'](?:${NAME_IN_TEXT})\\\\?["']\\s*:\\s*)(${QUOTED_VALUE})`,
  'gi'
);

/** `Bearer` or `Basic` and what follows. */
export const REPORT_AUTHORIZATION_VALUE = /\b(Bearer|Basic)(\s+)([^\s"',;]+)/gi;

/** A text that starts like a JSON web token. */
export const REPORT_WEB_TOKEN = /\beyJ[\w.-]{8,}/g;

/** `Bearer` or `Basic` and what follows, at the end of a text that was cut. */
export const REPORT_CUT_AUTHORIZATION_VALUE =
  /\b(Bearer|Basic)(\s+)[^\s"',;]*$/i;

// What a file holds that only its owner may read (`utils/SecretContent.ts`).

/** A PEM block of a private key, of any kind. */
export const FILE_PEM_PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/;

/** A JSON Web Key names its type ... */
export const FILE_KEY_TYPE = /"kty\\*"\s*:/;

/**
 * ... and one that is private or symmetric has the member `d` or `k`, or `priv` when it is a post-quantum key (`kty` `AKP`,
 * RFC 9964).
 */
export const FILE_PRIVATE_KEY_MEMBER =
  /"(?:[dk]|priv)\\*"\s*:\s*\\*"[A-Za-z0-9_+/=-]{16}/;

/** A value that the platform encrypted. */
export const FILE_ENCRYPTED_VALUE = /"\$crypto\\*"\s*:/;

/** The value of a secret that an export was asked to include. */
export const FILE_SECRET_VALUE = /"activeValue\\*"\s*:\s*(?:\\*"(?!\\*")|\{)/;
