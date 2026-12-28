// Where a security report goes, as a deployment says it at `/.well-known/security.txt`
// (RFC 9116): what the configuration says of it, and the text of the file. This module imports
// nothing of the HTTP stack: every role reads the configuration.

/** Where RFC 9116 has the file: under the well-known path of the host it speaks for. */
export const SECURITY_TXT_PATH = "/.well-known/security.txt";

/**
 * For how long a copy of the file is to be believed, from the moment it was asked for. The file
 * is written from the running configuration for every request, so what the deployment answers
 * is never stale; the time is for a copy someone took away. Thirty days keep such a copy good
 * through the weeks a report takes to write, and end what it says a month after the operator
 * changed or withdrew a contact; the RFC asks for less than a year.
 */
export const SECURITY_TXT_VALID_MS = 30 * 86_400_000;

/** What the operator said of where a security report goes. */
export interface SecurityContact {
  /** Where a report goes, the preferred way first: each an `https:` or a `mailto:` URI. */
  readonly contacts: readonly string[];
  /** Where the deployment's policy on reports is read, when it has one: an `https:` URI. */
  readonly policy: string | undefined;
}

/** How many contacts a deployment names at most: more than anyone would try in turn. */
export const MAX_SECURITY_CONTACTS = 10;
/** How long one URI may be: as long as a link anyone follows. */
const MAX_URI_LENGTH = 2000;
/**
 * The characters a URI is written in (RFC 3986), but for the comma, which separates the entries
 * of a list here and is written `%2C` inside one. A value goes into a line of the file as it
 * stands, so nothing else may be in it: no space, no line end, nothing outside ASCII.
 */
const URI_TEXT = /^(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+;=]|%[0-9A-Fa-f]{2})+$/;
/**
 * A link over TLS whose host stands right after the scheme: the URL parser passes over slashes
 * written before a host, and would take the first word of a path for one.
 */
const HTTPS_URI = /^https:\/\/[A-Za-z0-9[]/;
/** One address to write to (RFC 6068), with the fields of a message after it where some are given. */
const MAILTO_URI = /^mailto:[^@/?#]+@[^@/?#]+(?:\?[^#]*)?$/;

const isUriText = (text: string): boolean => text.length <= MAX_URI_LENGTH && URI_TEXT.test(text);

/** Whether the text is a link over TLS to a host, with nothing to sign in with written into it. */
function isHttpsUri(text: string): boolean {
  if (!isUriText(text) || !HTTPS_URI.test(text) || !URL.canParse(text)) {
    return false;
  }
  const url = new URL(text);
  return url.hostname !== "" && url.username === "" && url.password === "";
}

/**
 * `SECURITY_CONTACT` as written: URIs separated by commas, each a link over TLS or one address
 * to write to, such as `mailto:security@example.com,https://example.com/security`. They are
 * kept in the order written, which the file gives as the order of preference, each once.
 * `undefined` for anything else: one entry that is no such URI, or more entries than a
 * deployment names.
 */
export function parseSecurityContacts(text: string): readonly string[] | undefined {
  const entries = text
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  const contacts = [...new Set(entries)];
  const valid = contacts.every(
    (contact) => isHttpsUri(contact) || (isUriText(contact) && MAILTO_URI.test(contact)),
  );
  return valid && contacts.length > 0 && contacts.length <= MAX_SECURITY_CONTACTS
    ? contacts
    : undefined;
}

/** `SECURITY_POLICY` as written: one link over TLS. `undefined` for anything else. */
export function parseSecurityPolicy(text: string): string | undefined {
  const policy = text.trim();
  return isHttpsUri(policy) ? policy : undefined;
}

/**
 * The file of RFC 9116 for what the operator said, asked for at `now`: a `Contact` line for
 * each contact, in their order; `Expires`, {@link SECURITY_TXT_VALID_MS} from now, as the date
 * and time of RFC 3339 in UTC, to the second; `Canonical`, where the deployment names its
 * public origin and that origin is one of `https`, which is all the RFC lets the field hold of
 * the web; and `Policy`, where the operator gave one. Every line ends with a line feed.
 */
export function securityTxt(
  said: SecurityContact,
  at: {
    /** The origin visitors use, where the deployment names one. */
    readonly publicUrl: string | undefined;
    readonly now: Date;
  },
): string {
  const expires = new Date(at.now.getTime() + SECURITY_TXT_VALID_MS)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
  const lines = [
    ...said.contacts.map((contact) => `Contact: ${contact}`),
    `Expires: ${expires}`,
    ...(at.publicUrl?.startsWith("https://") === true
      ? [`Canonical: ${at.publicUrl}${SECURITY_TXT_PATH}`]
      : []),
    ...(said.policy === undefined ? [] : [`Policy: ${said.policy}`]),
  ];
  return lines.map((line) => `${line}\n`).join("");
}
