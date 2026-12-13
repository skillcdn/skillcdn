import type { FetchLike } from "@skillcdn/client";
import { describe, expect, it } from "vitest";
import { PackError } from "./pack.js";
import {
  type AddressesOf,
  beforeSending,
  handedIn,
  isNearAddress,
  plainHttpHosts,
  plainHttpRefusal,
  refusedBy,
  runTransport,
  systemAddresses,
} from "./plain-http.js";
import { ReadMisuse } from "./read.js";

// Which deployments the command speaks plain HTTP to (ADR-0176). Every name is answered by the
// resolver a test hands in; the system's is asked for `localhost` alone, which no network answers.

/** A resolver that knows the names it is given, counts what it is asked, and no other name. */
function resolver(names: Record<string, readonly string[]>): AddressesOf & { asked: string[] } {
  const asked: string[] = [];
  const addressesOf: AddressesOf = async (name) => {
    asked.push(name);
    const addresses = names[name];
    if (addresses === undefined) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND" });
    }
    return addresses;
  };
  return Object.assign(addressesOf, { asked });
}

const NOBODY = resolver({});

describe("an address plain HTTP is spoken to (ADR-0176)", () => {
  it("is this machine or one of a private network, for IPv4", () => {
    for (const near of [
      // This machine.
      "127.0.0.1",
      "127.255.255.254",
      // Private networks.
      "10.0.0.0",
      "10.1.2.3",
      "10.255.255.255",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "192.168.255.255",
      // Link-local.
      "169.254.0.1",
      "169.254.255.255",
      // The shared space between a provider and its customers, which overlay networks use.
      "100.64.0.1",
      "100.127.255.255",
    ]) {
      expect(isNearAddress(near), near).toBe(true);
    }
    for (const far of [
      "0.0.0.0",
      "9.255.255.255",
      "11.0.0.1",
      "100.63.255.255",
      "100.128.0.1",
      "126.255.255.255",
      "128.0.0.1",
      "169.253.255.255",
      "169.255.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "192.167.255.255",
      "192.169.0.1",
      "192.0.2.7",
      "198.51.100.1",
      "203.0.113.9",
      "255.255.255.255",
    ]) {
      expect(isNearAddress(far), far).toBe(false);
    }
  });

  it("is this machine, a link-local or a unique local address, for IPv6", () => {
    for (const near of [
      "::1",
      "fe80::1",
      "fe80::1ff:fe23:4567:890a",
      "febf:ffff::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    ]) {
      expect(isNearAddress(near), near).toBe(true);
    }
    for (const far of [
      "::",
      "::2",
      "fbff::1",
      "fe00::1",
      "fec0::1",
      "ff02::1",
      "2001:db8::1",
      "2606:4700::1111",
      // An IPv4 address written into the first of the address space is no mapped one.
      "::10.1.2.3",
      "64:ff9b::a01:203",
    ]) {
      expect(isNearAddress(far), far).toBe(false);
    }
  });

  it("reads an IPv4 address mapped into IPv6 as the IPv4 address it is", () => {
    for (const near of [
      "::ffff:10.1.2.3",
      "::ffff:a01:203",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:192.168.1.5",
      "::ffff:c0a8:105",
      "::ffff:100.64.0.1",
    ]) {
      expect(isNearAddress(near), near).toBe(true);
    }
    for (const far of [
      "::ffff:8.8.8.8",
      "::ffff:808:808",
      "::ffff:203.0.113.9",
      "::ffff:0.0.0.0",
    ]) {
      expect(isNearAddress(far), far).toBe(false);
    }
  });

  it("takes the brackets of a URL's host and the interface a resolver names", () => {
    expect(isNearAddress("[::1]")).toBe(true);
    expect(isNearAddress("[fd12:3456::1]")).toBe(true);
    expect(isNearAddress("[::ffff:a01:203]")).toBe(true);
    expect(isNearAddress("[2001:db8::1]")).toBe(false);
    expect(isNearAddress("fe80::1%eth0")).toBe(true);
    expect(isNearAddress("fe80::1%12")).toBe(true);
    expect(isNearAddress("2001:db8::1%eth0")).toBe(false);
  });

  it("is nothing that is not an address", () => {
    for (const text of [
      "",
      "localhost",
      "10.1.2",
      "10.1.2.3.4",
      "10.1.2.300",
      "10.1.2.3:11188",
      "[10.1.2.3]",
      "[::1",
      "::1]",
      "packs.internal",
      "10.1.2.3 ",
      "10.1.2.3/8",
    ]) {
      expect(isNearAddress(text), JSON.stringify(text)).toBe(false);
    }
  });
});

describe("why an origin is not spoken to over plain HTTP (ADR-0176)", () => {
  it("takes https:// for any host, and asks nothing", async () => {
    for (const url of [
      "https://skillcdn.example",
      "https://203.0.113.9:8443",
      "https://[2001:db8::1]",
      "https://packs.internal/api/v1/mounts/gh/acme/skills",
    ]) {
      expect(await plainHttpRefusal(url, NOBODY), url).toBeUndefined();
    }
    expect(NOBODY.asked).toEqual([]);
  });

  it("takes http:// for this machine and for an address of a private network, on any port", async () => {
    for (const url of [
      "http://localhost",
      "http://localhost:11188",
      "http://127.0.0.1:11188",
      "http://[::1]:11188",
      "http://10.1.2.3",
      "http://10.1.2.3:11188",
      "http://10.1.2.3:11188/api/v1/mounts/gh/acme/skills?path=a",
      "http://172.20.0.4:80",
      "http://192.168.1.5:11189",
      "http://169.254.7.7:11188",
      "http://100.100.4.2:11188",
      "http://[fe80::1]:11188",
      "http://[fd12:3456::1]:11188",
      "http://[FD12:3456::1]:11188",
      "http://[::ffff:10.1.2.3]:11188",
      // As the URL parser reads what stands for an address: a short form, a hexadecimal one.
      "http://127.1:11188",
      "http://0x0a.1.2.3",
      "http://[0:0:0:0:0:0:0:1]",
    ]) {
      expect(await plainHttpRefusal(url, NOBODY), url).toBeUndefined();
    }
    expect(NOBODY.asked).toEqual([]);
  });

  it("refuses http:// for any other address, and says why and what to do", async () => {
    for (const url of [
      "http://203.0.113.9",
      "http://203.0.113.9:11188",
      "http://0.0.0.0:11188",
      "http://172.32.0.1",
      "http://[2001:db8::1]:11188",
      "http://[::ffff:203.0.113.9]",
      "http://[::]:11188",
      // A leading zero makes a part octal: 010.1.2.3 is 8.1.2.3, and no private address.
      "http://010.1.2.3",
    ]) {
      const refusal = await plainHttpRefusal(url, NOBODY);
      expect(refusal, url).toContain("is not reached over plain HTTP");
      expect(refusal, url).toContain("https://");
    }
    expect(NOBODY.asked).toEqual([]);
    expect(await plainHttpRefusal("http://203.0.113.9:11188/api/v1/skills", NOBODY)).toBe(
      "http://203.0.113.9:11188 is not reached over plain HTTP: 203.0.113.9 is neither this machine nor an address of a private network, and a token sent there would travel unencrypted. Name the deployment with https://, or list the host in SKILLCDN_PLAIN_HTTP where the network is your own.",
    );
    expect(await plainHttpRefusal("http://[2001:db8::1]", NOBODY)).toContain(
      "http://[2001:db8::1] is not reached over plain HTTP: 2001:db8::1 is neither",
    );
  });

  it("takes a name one address of which is this machine's or a private network's", async () => {
    const addressesOf = resolver({
      "packs.internal": ["10.1.2.3"],
      "this.internal": ["127.0.0.1", "::1"],
      // A machine is registered with every address it has: a routable IPv6 address beside its
      // private IPv4 one where the network has IPv6, and the other way round.
      "workbench-7": ["192.168.1.5", "fe80::1ff:fe23:4567:890a%12", "2001:db8::5"],
      "six.internal": ["203.0.113.9", "fd12:3456::5"],
      "last.internal": ["203.0.113.9", "2001:db8::5", "10.1.2.3"],
      "odd.internal": ["not an address", "10.1.2.3"],
    });
    for (const url of [
      "http://packs.internal:11188",
      "http://this.internal",
      "http://workbench-7:11189/local/a",
      "http://six.internal:11188",
      "http://last.internal",
      "http://odd.internal",
      // The name is asked for without its port, as the URL parser writes it.
      "http://PACKS.internal:11188",
    ]) {
      expect(await plainHttpRefusal(url, addressesOf), url).toBeUndefined();
    }
    expect(addressesOf.asked).toEqual([
      "packs.internal",
      "this.internal",
      "workbench-7",
      "six.internal",
      "last.internal",
      "odd.internal",
      "packs.internal",
    ]);
  });

  it("refuses a name no address of which is either, and names one it resolves to", async () => {
    const addressesOf = resolver({
      "example.com": ["203.0.113.9", "2001:db8::5"],
      "six.example": ["2001:db8::5"],
      "mapped.example": ["::ffff:203.0.113.9"],
      "nowhere.example": ["0.0.0.0", "::"],
      "odd.example": ["not an address"],
    });
    expect(await plainHttpRefusal("http://example.com", addressesOf)).toBe(
      "http://example.com is not reached over plain HTTP: example.com resolves to no address of this machine or of a private network (it resolves to 203.0.113.9), and a token sent there would travel unencrypted. Name the deployment with https://, or list the host in SKILLCDN_PLAIN_HTTP where the network is your own.",
    );
    for (const url of [
      "http://six.example:11188",
      "http://mapped.example",
      "http://nowhere.example",
      "http://odd.example",
    ]) {
      const refusal = await plainHttpRefusal(url, addressesOf);
      expect(refusal, url).toContain(
        "resolves to no address of this machine or of a private network (it resolves to ",
      );
      expect(refusal, url).toContain("SKILLCDN_PLAIN_HTTP");
    }
  });

  it("fails for a name that does not resolve as a deployment that cannot be reached", async () => {
    const addressesOf = resolver({ "empty.example": [] });
    for (const url of ["http://nothing.example:11188", "http://empty.example"]) {
      const failed = await plainHttpRefusal(url, addressesOf).catch((error: unknown) => error);
      expect(failed).toBeInstanceOf(PackError);
      expect(failed).toMatchObject({
        status: 0,
        code: "network",
        message: "The server could not be reached.",
      });
    }
  });
});

describe("the hosts a person lists as theirs to read over plain HTTP (ADR-0176)", () => {
  const NO_LIST =
    "SKILLCDN_PLAIN_HTTP lists host names and IP addresses between commas, with no scheme, no port and no wildcard: what it holds is no such list.";

  it("reads host names and addresses between commas, as the URL parser writes a host", () => {
    for (const none of [undefined, "", "  "]) {
      expect([...(plainHttpHosts(none) ?? ["no list"])]).toEqual([]);
    }
    expect([
      ...(plainHttpHosts(
        "Packs.Example, 203.0.113.9 ,2001:DB8::5,[fd12:3456::5],bücher.example,packs",
      ) ?? ["no list"]),
    ]).toEqual([
      "packs.example",
      "203.0.113.9",
      "[2001:db8::5]",
      "[fd12:3456::5]",
      "xn--bcher-kva.example",
      "packs",
    ]);
  });

  it("reads nothing from a value that holds more than hosts, or less", () => {
    for (const malformed of [
      "http://example.com",
      "//example.com",
      "example.com:11188",
      "203.0.113.9:80",
      "[2001:db8::5]:11188",
      "example.com/",
      "example.com/path",
      "example.com?x",
      "example.com#x",
      "someone@example.com",
      "*",
      "*.example.com",
      "example.com,",
      ",example.com",
      "example.com,,203.0.113.9",
      "example.com 203.0.113.9",
      "example.com;203.0.113.9",
      "[203.0.113.9]",
      "[example.com]",
      "2001:db8::5%eth0",
      "exa%6dple.com",
      "example_one.com",
      "-example.com",
      "example..com",
      "999.1.1.1",
      "example.com\\x",
      "'example.com'",
    ]) {
      expect(plainHttpHosts(malformed), JSON.stringify(malformed)).toBeUndefined();
    }
  });

  it("takes a listed host whatever it resolves to, on any port, and resolves nothing for it", async () => {
    const addressesOf = resolver({
      "example.com": ["203.0.113.9"],
      "www.example.com": ["203.0.113.10"],
      "example.com.other.example": ["203.0.113.10"],
    });
    const listed = "Example.COM, 203.0.113.9,2001:db8::5 , [2001:db8::6]";
    for (const url of [
      "http://example.com",
      "http://example.com:11188/api/v1/skills",
      "http://EXAMPLE.com",
      "http://203.0.113.9:11188",
      "http://[2001:db8::5]:11188",
      "http://[2001:DB8::6]",
    ]) {
      expect(await plainHttpRefusal(url, addressesOf, listed), url).toBeUndefined();
    }
    expect(addressesOf.asked).toEqual([]);
    // A host that is not listed is held to the rule: no part of a listed name names another.
    for (const url of [
      "http://203.0.113.10",
      "http://[2001:db8::7]",
      "http://www.example.com",
      "http://example.com.other.example",
    ]) {
      expect(await plainHttpRefusal(url, addressesOf, listed), url).toContain(
        "is not reached over plain HTTP",
      );
    }
  });

  it("refuses every http:// origin while the variable is no such list, without saying the value back", async () => {
    for (const url of ["http://203.0.113.9", "http://example.com", "http://localhost:11188"]) {
      expect(await plainHttpRefusal(url, NOBODY, "http://203.0.113.9"), url).toBe(NO_LIST);
    }
    expect(NOBODY.asked).toEqual([]);
    // What is read over https:// asks nothing of the variable.
    expect(await plainHttpRefusal("https://skillcdn.example", NOBODY, "*")).toBeUndefined();
  });
});

describe("the system's resolver (ADR-0176)", () => {
  it("gives every address of a name, as it does for this machine's own", async () => {
    const addresses = await systemAddresses("localhost");
    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.every(isNearAddress)).toBe(true);
  });
});

/** A transport that answers every request and keeps what it was asked. */
function recording(): { readonly fetch: FetchLike; readonly sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    fetch: async (input) => {
      sent.push(input);
      return new Response("{}");
    },
  };
}

describe("the transport of a run (ADR-0176)", () => {
  it("sends over https:// and to this machine without asking a resolver", async () => {
    const inner = recording();
    const fetch = runTransport(inner.fetch, NOBODY);
    await fetch("https://skillcdn.example/api/v1/mounts/gh/acme/skills", {});
    await fetch("http://localhost:11188/api/v1/mounts/gh/acme/skills", {});
    await fetch("http://10.1.2.3:11188/api/v1/mounts/gh/acme/skills", {});
    expect(inner.sent).toHaveLength(3);
    expect(NOBODY.asked).toEqual([]);
    expect(refusedBy(fetch)).toBeUndefined();
  });

  it("resolves a name once in a run, before the first request to its origin", async () => {
    const inner = recording();
    const addressesOf = resolver({ "packs.internal": ["10.1.2.3"] });
    const fetch = runTransport(inner.fetch, addressesOf);
    await Promise.all([
      fetch("http://packs.internal:11188/api/v1/mounts/gh/acme/skills", {}),
      fetch("http://packs.internal:11188/api/v1/skills/gh/acme/skills", {}),
    ]);
    await fetch("http://packs.internal:11188/api/v1/files/gh/acme/skills?path=a", {});
    expect(inner.sent).toHaveLength(3);
    expect(addressesOf.asked).toEqual(["packs.internal"]);
  });

  it("sends nothing to an origin it refuses, and keeps what it refused", async () => {
    const inner = recording();
    const addressesOf = resolver({ "example.com": ["203.0.113.9"] });
    const fetch = runTransport(inner.fetch, addressesOf);
    const first = await fetch("http://example.com/api/v1/mounts/gh/acme/skills", {
      headers: { authorization: "Bearer scdn_secret" },
    }).catch((error: unknown) => error);
    expect(first).toBeInstanceOf(ReadMisuse);
    expect(first).toMatchObject({
      message: expect.stringContaining("http://example.com is not reached over plain HTTP"),
    });
    const second = await fetch("http://example.com/api/v1/skills/gh/acme/skills", {}).catch(
      (error: unknown) => error,
    );
    expect(second).toBeInstanceOf(ReadMisuse);
    const literal = await fetch("http://203.0.113.9:11188/api/v1/skills/gh/acme/skills", {}).catch(
      (error: unknown) => error,
    );
    expect(literal).toBeInstanceOf(ReadMisuse);
    expect(inner.sent).toEqual([]);
    expect(addressesOf.asked).toEqual(["example.com"]);
    // The first refusal of the run is the one it ends with.
    expect(refusedBy(fetch)).toContain("http://example.com is not reached over plain HTTP");
    expect(refusedBy(fetch)).not.toContain("scdn_secret");
  });

  it("sends nothing to a name that does not resolve, and fails as a deployment out of reach", async () => {
    const inner = recording();
    const fetch = runTransport(inner.fetch, resolver({}));
    const failed = await fetch("http://nothing.example/api/v1/mounts/gh/acme/skills", {}).catch(
      (error: unknown) => error,
    );
    expect(failed).toBeInstanceOf(PackError);
    expect(failed).toMatchObject({ status: 0, code: "network" });
    expect(inner.sent).toEqual([]);
    // A name that is not known is no misuse: the run ends as it does for any deployment out of reach.
    expect(refusedBy(fetch)).toBeUndefined();
  });

  it("answers for an origin before anything is sent, with the same answer a request gets", async () => {
    const inner = recording();
    const addressesOf = resolver({
      "packs.internal": ["10.1.2.3"],
      "example.com": ["203.0.113.9"],
    });
    const fetch = runTransport(inner.fetch, addressesOf);
    await beforeSending(fetch, "https://skillcdn.example");
    await beforeSending(fetch, "http://packs.internal:11188");
    await fetch("http://packs.internal:11188/api/v1/mounts/gh/acme/skills", {});
    const refused = await beforeSending(fetch, "http://example.com").catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ReadMisuse);
    expect(refusedBy(fetch)).toContain("http://example.com is not reached over plain HTTP");
    const unknown = await beforeSending(fetch, "http://nothing.example").catch(
      (error: unknown) => error,
    );
    expect(unknown).toBeInstanceOf(PackError);
    expect(inner.sent).toHaveLength(1);
    expect(addressesOf.asked).toEqual(["packs.internal", "example.com", "nothing.example"]);
  });

  it("sends to the hosts the person listed, and keeps a list that is none as what it refused", async () => {
    const inner = recording();
    const addressesOf = resolver({ "example.com": ["203.0.113.9"] });
    const fetch = runTransport(inner.fetch, addressesOf, "example.com,203.0.113.9");
    await fetch("http://example.com/api/v1/mounts/gh/acme/skills", {});
    await fetch("http://203.0.113.9:11188/api/v1/mounts/gh/acme/skills", {});
    expect(inner.sent).toHaveLength(2);
    expect(addressesOf.asked).toEqual([]);
    expect(refusedBy(fetch)).toBeUndefined();
    const other = recording();
    const unread = runTransport(other.fetch, addressesOf, "example.com:11188");
    const refused = await unread("http://example.com:11188/api/v1/skills", {}).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ReadMisuse);
    expect(refusedBy(unread)).toContain("SKILLCDN_PLAIN_HTTP lists host names and IP addresses");
    expect(refusedBy(unread)).not.toContain("example.com");
    expect(other.sent).toEqual([]);
  });

  it("leaves to the transport under it what is no URL of a deployment", async () => {
    const inner = recording();
    const fetch = runTransport(inner.fetch, NOBODY);
    await fetch("not a url", {});
    await fetch("data:text/plain,x", {});
    expect(inner.sent).toEqual(["not a url", "data:text/plain,x"]);
  });

  it("says what it was made over, for what is asked beside a deployment", () => {
    const inner = recording();
    expect(handedIn(runTransport(inner.fetch, NOBODY))).toBe(inner.fetch);
    // None was handed in: the run sends with the platform's, and nothing else is asked through it.
    expect(handedIn(runTransport(undefined, NOBODY))).toBeUndefined();
    // A transport that is no run's is what it is.
    expect(handedIn(inner.fetch)).toBe(inner.fetch);
    expect(handedIn(undefined)).toBeUndefined();
    expect(refusedBy(inner.fetch)).toBeUndefined();
    expect(refusedBy(undefined)).toBeUndefined();
  });
});
