import type { FetchLike } from "@skillcdn/client";
import { describe, expect, it } from "vitest";
import { PackError } from "./pack.js";
import {
  type AddressesOf,
  beforeSending,
  handedIn,
  isNearAddress,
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
      "http://203.0.113.9:11188 is not reached over plain HTTP: 203.0.113.9 is neither this machine nor an address of a private network, and a token sent there would travel unencrypted. Name the deployment with https://.",
    );
    expect(await plainHttpRefusal("http://[2001:db8::1]", NOBODY)).toContain(
      "http://[2001:db8::1] is not reached over plain HTTP: 2001:db8::1 is neither",
    );
  });

  it("takes a name every address of which is this machine's or a private network's", async () => {
    const addressesOf = resolver({
      "packs.internal": ["10.1.2.3"],
      "workbench-7": ["192.168.1.5", "fe80::1ff:fe23:4567:890a%12", "fd12:3456::5"],
      "this.internal": ["127.0.0.1", "::1"],
    });
    expect(await plainHttpRefusal("http://packs.internal:11188", addressesOf)).toBeUndefined();
    expect(await plainHttpRefusal("http://workbench-7:11189/local/a", addressesOf)).toBeUndefined();
    expect(await plainHttpRefusal("http://this.internal", addressesOf)).toBeUndefined();
    // The name is asked for without its port, as the URL parser writes it.
    expect(await plainHttpRefusal("http://PACKS.internal:11188", addressesOf)).toBeUndefined();
    expect(addressesOf.asked).toEqual([
      "packs.internal",
      "workbench-7",
      "this.internal",
      "packs.internal",
    ]);
  });

  it("refuses a name any address of which is neither, and names that address", async () => {
    const addressesOf = resolver({
      "example.com": ["203.0.113.9"],
      "mixed.example": ["10.1.2.3", "203.0.113.9"],
      "six.example": ["192.168.1.5", "2001:db8::5"],
      "mapped.example": ["::ffff:203.0.113.9"],
    });
    expect(await plainHttpRefusal("http://example.com", addressesOf)).toBe(
      "http://example.com is not reached over plain HTTP: example.com resolves to 203.0.113.9, which is neither this machine nor an address of a private network, and a token sent there would travel unencrypted. Name the deployment with https://, or by its address on the private network.",
    );
    expect(await plainHttpRefusal("http://mixed.example:11188", addressesOf)).toContain(
      "http://mixed.example:11188 is not reached over plain HTTP: mixed.example resolves to 203.0.113.9,",
    );
    expect(await plainHttpRefusal("http://six.example", addressesOf)).toContain(
      "six.example resolves to 2001:db8::5,",
    );
    expect(await plainHttpRefusal("http://mapped.example", addressesOf)).toContain(
      "is not reached over plain HTTP",
    );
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

  it("refuses what the resolver answers that is no address", async () => {
    const addressesOf = resolver({ "odd.example": ["10.1.2.3", "not an address"] });
    expect(await plainHttpRefusal("http://odd.example", addressesOf)).toContain(
      "is not reached over plain HTTP",
    );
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
