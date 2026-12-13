import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { FetchLike } from "@skillcdn/client";
import { originOf } from "./credentials.js";
import { PackError } from "./pack.js";
import { ReadMisuse } from "./read.js";

// Which deployments the command speaks plain HTTP to (ADR-0176): one on this machine or on a
// private network, where an installation without TLS is reached by the machines beside it, and
// no other, so that a token does not cross the internet unencrypted because an origin was
// written with the wrong scheme. Whether an origin is spelled as one is `originOf`'s to say,
// with nothing asked; whether an `http://` one is near is asked here, once in a run for each
// origin and before anything is sent to it, by the transport every request of the run passes.
// The rule is for that accident, not for whoever answers for a name: a name is near when one of
// its addresses is, since a machine of a private network is registered with every address it has.

/** Every address a host name resolves to; throws for a name that resolves to none. */
export type AddressesOf = (name: string) => Promise<readonly string[]>;

/** The system's resolver, which the platform's `fetch` connects by as well. */
export const systemAddresses: AddressesOf = async (name) =>
  (await lookup(name, { all: true })).map((entry) => entry.address);

/** This machine and the networks no route of the internet leads into. */
const NEAR = new BlockList();
NEAR.addSubnet("127.0.0.0", 8, "ipv4");
NEAR.addSubnet("10.0.0.0", 8, "ipv4");
NEAR.addSubnet("172.16.0.0", 12, "ipv4");
NEAR.addSubnet("192.168.0.0", 16, "ipv4");
// Link-local.
NEAR.addSubnet("169.254.0.0", 16, "ipv4");
// The space shared between a provider and its customers, where overlay networks number theirs.
NEAR.addSubnet("100.64.0.0", 10, "ipv4");
NEAR.addAddress("::1", "ipv6");
NEAR.addSubnet("fe80::", 10, "ipv6");
// Unique local.
NEAR.addSubnet("fc00::", 7, "ipv6");

/**
 * Whether `written` is an address of this machine or of a private network: an IPv4 address, or
 * an IPv6 address as it is, in the brackets a URL's host has, or with the interface a resolver
 * names after it. An IPv4 address mapped into IPv6 is the IPv4 address. False for anything that
 * is no address.
 */
export function isNearAddress(written: string): boolean {
  const bracketed = /^\[(.+)\]$/.exec(written)?.[1];
  const address = (bracketed ?? written).replace(/%[^%]+$/, "");
  const family = isIP(address);
  if (family === 0 || (bracketed !== undefined && family !== 6)) {
    return false;
  }
  return NEAR.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The variable in which a person lists the hosts that are theirs to read over plain HTTP
 * whatever they resolve to: a private network numbered with addresses of the internet. It is
 * the person's environment that says so, and nothing a checkout carries: no file and no option.
 */
export const PLAIN_HTTP_VARIABLE = "SKILLCDN_PLAIN_HTTP";

/**
 * The hosts the variable lists, each as the URL parser writes a host, so in lower case and an
 * IPv6 address in brackets: host names and IP addresses between commas, with no scheme, no port
 * and no wildcard. None for a variable that is not set or empty; nothing for a value that is no
 * such list.
 */
export function plainHttpHosts(text: string | undefined): ReadonlySet<string> | undefined {
  const hosts = new Set<string>();
  if (text === undefined || text.trim() === "") {
    return hosts;
  }
  for (const entry of text.split(",")) {
    const written = entry.trim();
    // An IPv6 address is taken with the brackets a URL gives it or without them. Anything else
    // that holds a colon, a slash, a bracket or a percent sign names more than a host.
    const bare = /^\[(.*)\]$/.exec(written)?.[1] ?? written;
    const address = isIP(bare) === 6;
    if (!address && /[\s/:@?#%\\[\]]/.test(written)) {
      return undefined;
    }
    const origin = originOf(`http://${address ? `[${bare}]` : written}`);
    if (origin === undefined) {
      return undefined;
    }
    hosts.add(new URL(origin).hostname);
  }
  return hosts;
}

/** What is refused, as the person who named the deployment reads it. */
const refusal = (url: URL, why: string): string =>
  `${url.origin} is not reached over plain HTTP: ${why}, and a token sent there would travel unencrypted. Name the deployment with https://, or list the host in ${PLAIN_HTTP_VARIABLE} where the network is your own.`;

/** What a variable that is no list is answered with: the variable and the rule, never the value. */
const NO_LIST = `${PLAIN_HTTP_VARIABLE} lists host names and IP addresses between commas, with no scheme, no port and no wildcard: what it holds is no such list.`;

/**
 * Why `written`, a URL, is not sent to, or nothing where it is: `https://` goes anywhere, and
 * `http://` to `localhost`, to an address of this machine or of a private network, to a name one
 * address of which is such an address, and to a host `listed`, the value of the variable, names.
 * A name that resolves to nothing is a deployment that cannot be reached, which is what it is
 * over `https://`.
 */
export async function plainHttpRefusal(
  written: string,
  addressesOf: AddressesOf,
  listed?: string | undefined,
): Promise<string | undefined> {
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:") {
    return undefined;
  }
  const own = plainHttpHosts(listed);
  if (own === undefined) {
    return NO_LIST;
  }
  // The parser writes a host in lower case, an IPv4 address in its four parts whatever stood
  // for it, and an IPv6 address in brackets.
  const host = url.hostname;
  if (host === "localhost" || own.has(host)) {
    return undefined;
  }
  if (host.startsWith("[") || isIP(host) !== 0) {
    return isNearAddress(host)
      ? undefined
      : refusal(
          url,
          `${host.replace(/^\[|\]$/g, "")} is neither this machine nor an address of a private network`,
        );
  }
  let addresses: readonly string[];
  try {
    addresses = await addressesOf(host);
  } catch {
    addresses = [];
  }
  if (addresses.length === 0) {
    throw new PackError(0, "network", "The server could not be reached.");
  }
  // One address of a private network makes the name a machine of it: such a machine is
  // registered with every address it has, a routable IPv6 one among them.
  return addresses.some(isNearAddress)
    ? undefined
    : refusal(
        url,
        `${host} resolves to no address of this machine or of a private network (it resolves to ${addresses[0]})`,
      );
}

/** What a run's transport keeps: what it was made over, its answers, and what it refused. */
interface Run {
  readonly given: FetchLike | undefined;
  readonly refusal: (url: string) => Promise<string | undefined>;
  refused: string | undefined;
}

const RUNS = new WeakMap<FetchLike, Run>();

/**
 * The transport of one run of the command, over the one handed in or the platform's: before the
 * first request to an `http://` origin it asks whether plain HTTP is spoken there, once, and
 * sends nothing where it is not. What it refuses is a misuse, and kept, since whoever sent the
 * request may answer a failure with words of its own. `listed` is the value of the variable
 * that names the person's own hosts.
 */
export function runTransport(
  given: FetchLike | undefined,
  addressesOf: AddressesOf,
  listed?: string | undefined,
): FetchLike {
  const send: FetchLike = given ?? ((input, init) => fetch(input, init));
  const answers = new Map<string, Promise<string | undefined>>();
  const run: Run = {
    given,
    refused: undefined,
    refusal: async (written) => {
      let origin: string;
      try {
        origin = new URL(written).origin;
      } catch {
        return undefined;
      }
      let answer = answers.get(origin);
      if (answer === undefined) {
        answer = plainHttpRefusal(written, addressesOf, listed);
        answers.set(origin, answer);
      }
      const refused = await answer;
      run.refused ??= refused;
      return refused;
    },
  };
  const transport: FetchLike = async (input, init) => {
    const refused = await run.refusal(input);
    if (refused !== undefined) {
      throw new ReadMisuse(refused);
    }
    return send(input, init);
  };
  RUNS.set(transport, run);
  return transport;
}

/**
 * The transport a run's was made over, where one was handed in: what is asked beside a
 * deployment, an embeddings server or the registry, is asked through it as before.
 */
export function handedIn(fetch: FetchLike | undefined): FetchLike | undefined {
  const run = fetch === undefined ? undefined : RUNS.get(fetch);
  return run === undefined ? fetch : run.given;
}

/**
 * Stops before anything is sent to `url`, or kept for it, where a request to it would be
 * refused: with the misuse the request would end as.
 */
export async function beforeSending(fetch: FetchLike | undefined, url: string): Promise<void> {
  const run = fetch === undefined ? undefined : RUNS.get(fetch);
  const refused = await (run === undefined
    ? plainHttpRefusal(url, systemAddresses)
    : run.refusal(url));
  if (refused !== undefined) {
    throw new ReadMisuse(refused);
  }
}

/** What the run's transport refused, the first of it, or nothing. */
export function refusedBy(fetch: FetchLike | undefined): string | undefined {
  return fetch === undefined ? undefined : RUNS.get(fetch)?.refused;
}
