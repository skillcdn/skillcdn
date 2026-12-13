// What a browser may be used for (ADR-0177): the pages of which other origins may read the
// deployment, and the names it answers under. This module is what the configuration says of the
// two, and imports nothing of the HTTP stack: every role reads the configuration.

/**
 * Which pages of other origins may read the deployment through a browser: `*`, any, without
 * credentials; or those of the origins listed, each as a browser writes it in `Origin`. An empty
 * list is none.
 */
export type CorsOrigins = "*" | readonly string[];

export interface BrowserRules {
  readonly corsOrigins: CorsOrigins;
  /**
   * The host names the deployment answers under beside `localhost` and an IP address.
   * `undefined`: every name is answered.
   */
  readonly hostNames: readonly string[] | undefined;
}

/** A host name as DNS has one: labels of letters, digits and hyphens, with dots between. */
const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const entriesOf = (text: string): readonly string[] =>
  text
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");

/**
 * An origin as a browser writes it, of an entry written as one: a scheme of the web, a host and
 * perhaps a port, with nothing after them. A host with a wildcard is no origin any page has.
 */
function originOf(entry: string): string | undefined {
  if (!/^https?:\/\//i.test(entry) || !URL.canParse(entry)) {
    return undefined;
  }
  const url = new URL(entry);
  const plain = url.pathname === "/" && url.search === "" && url.hash === "" && url.username === "";
  const named = HOST_NAME.test(url.hostname) || url.hostname.startsWith("[");
  return plain && named && url.password === "" ? url.origin : undefined;
}

/**
 * `CORS_ORIGINS` as written: `*`, `none`, or origins separated by commas, such as
 * `https://app.example,http://10.0.0.7:8080`. `undefined` for anything else, one of the two
 * words among origins included.
 */
export function parseCorsOrigins(text: string): CorsOrigins | undefined {
  const entries = entriesOf(text);
  const [only] = entries;
  if (entries.length === 1 && (only === "*" || only === "none")) {
    return only === "*" ? "*" : [];
  }
  const origins = new Set<string>();
  for (const entry of entries) {
    const origin = originOf(entry);
    if (origin === undefined) {
      return undefined;
    }
    origins.add(origin);
  }
  return origins.size > 0 ? [...origins] : undefined;
}

/**
 * `ALLOWED_HOSTS` as written: host names separated by commas, without a scheme or a port, in
 * lower case. `undefined` for anything else, a wildcard included.
 */
export function parseHostNames(text: string): readonly string[] | undefined {
  const names = entriesOf(text).map((name) => name.toLowerCase());
  return names.length > 0 && names.every((name) => HOST_NAME.test(name))
    ? [...new Set(names)]
    : undefined;
}

/**
 * The rules of a deployment, from what it was configured with. What it leaves unsaid follows
 * the one fact, whether it reads repositories from a git host. With one, what it serves to
 * everyone anyone may read anyway: a page of any origin reads it, under any name. Without one
 * it serves the people of a network of its own, and a browser there is not to be the way in for
 * a page from elsewhere: no page of another origin reads it, and it answers under the host of
 * its public URL and the names it was given. A deployment that names hosts has them checked
 * whatever it reads from.
 */
export function browserRulesOf(deployment: {
  readonly gitHost: boolean;
  readonly corsOrigins?: CorsOrigins | undefined;
  readonly allowedHosts?: readonly string[] | undefined;
  /** The origin visitors use, where the deployment names one. */
  readonly publicUrl?: string | undefined;
}): BrowserRules {
  const { gitHost, allowedHosts, publicUrl } = deployment;
  return {
    corsOrigins: deployment.corsOrigins ?? (gitHost ? "*" : []),
    hostNames:
      gitHost && allowedHosts === undefined
        ? undefined
        : [
            ...(publicUrl === undefined ? [] : [new URL(publicUrl).hostname]),
            ...(allowedHosts ?? []),
          ],
  };
}
