import { RequestLimitedError } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import {
  addressKey,
  BUCKETS,
  Limits,
  networkOf,
  parseRateLimits,
  personKey,
  RATE_LIMIT_DEFAULTS,
  RateLimiter,
  type RateLimits,
} from "./limits.js";

function clockAt(start = Date.UTC(2026, 0, 1)) {
  let now = start;
  return {
    clock: { now: () => new Date(now) },
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

/** Every bucket off but the ones given. */
function only(limits: Partial<RateLimits>): RateLimits {
  return {
    ...(Object.fromEntries(BUCKETS.map((bucket) => [bucket, undefined])) as RateLimits),
    ...limits,
  };
}

/** A limiter of these buckets alone, by a clock the test moves. */
function limiterOf(rates: Partial<RateLimits>, maxClients?: number) {
  const { clock, advance } = clockAt();
  return { limiter: new RateLimiter({ clock, limits: only(rates), maxClients }), advance };
}

describe("RateLimiter", () => {
  it("takes the count of a bucket within its window and says when the next is taken", () => {
    const { limiter, advance } = limiterOf({ register: { count: 2, seconds: 60 } });
    expect(limiter.take("register", "a")).toEqual({ allowed: true });
    advance(10);
    expect(limiter.take("register", "a")).toEqual({ allowed: true });
    expect(limiter.take("register", "a")).toEqual({ allowed: false, retryAfterSeconds: 50 });
    advance(49.5);
    expect(limiter.take("register", "a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it("takes again once the window that began with the first request is over", () => {
    const { limiter, advance } = limiterOf({ register: { count: 1, seconds: 60 } });
    expect(limiter.take("register", "a").allowed).toBe(true);
    advance(59);
    expect(limiter.take("register", "a").allowed).toBe(false);
    advance(1);
    expect(limiter.take("register", "a").allowed).toBe(true);
    // The new window began with that request, not with the refusal before it.
    advance(59);
    expect(limiter.take("register", "a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it("counts a refusal as nothing", () => {
    const { limiter, advance } = limiterOf({ connect: { count: 1, seconds: 10 } });
    limiter.take("connect", "a");
    for (let attempt = 0; attempt < 100; attempt += 1) {
      limiter.take("connect", "a");
    }
    advance(10);
    expect(limiter.take("connect", "a").allowed).toBe(true);
  });

  it("counts each client and each bucket apart", () => {
    const { limiter } = limiterOf({
      connect: { count: 1, seconds: 60 },
      register: { count: 1, seconds: 60 },
    });
    expect(limiter.take("connect", "a").allowed).toBe(true);
    expect(limiter.take("connect", "b").allowed).toBe(true);
    expect(limiter.take("register", "a").allowed).toBe(true);
    expect(limiter.take("connect", "a").allowed).toBe(false);
    expect(limiter.take("connect", "b").allowed).toBe(false);
  });

  it("says whether the next would be taken without counting it", () => {
    const { limiter, advance } = limiterOf({ "connect-code": { count: 1, seconds: 60 } });
    expect(limiter.check("connect-code", "a")).toEqual({ allowed: true });
    expect(limiter.check("connect-code", "a")).toEqual({ allowed: true });
    limiter.take("connect-code", "a");
    expect(limiter.check("connect-code", "a")).toEqual({ allowed: false, retryAfterSeconds: 60 });
    advance(60);
    expect(limiter.check("connect-code", "a")).toEqual({ allowed: true });
  });

  it("never refuses a client without a key, nor in a bucket that is off", () => {
    const { limiter } = limiterOf({ connect: { count: 1, seconds: 60 } });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(limiter.take("connect", undefined).allowed).toBe(true);
      expect(limiter.take("search", "a").allowed).toBe(true);
    }
    expect(limiter.remembered("connect")).toBe(0);
    expect(limiter.remembered("search")).toBe(0);
  });

  it("remembers a bounded number of clients, and forgets the ones that began first", () => {
    const { limiter, advance } = limiterOf({ connect: { count: 1, seconds: 60 } }, 3);
    for (const key of ["a", "b", "c"]) {
      limiter.take("connect", key);
      advance(1);
    }
    expect(limiter.remembered("connect")).toBe(3);
    expect(limiter.take("connect", "a").allowed).toBe(false);
    // A fourth client takes the place of the first, whose count is forgotten with it.
    limiter.take("connect", "d");
    expect(limiter.remembered("connect")).toBe(3);
    expect(limiter.check("connect", "a").allowed).toBe(true);
    expect(limiter.check("connect", "b").allowed).toBe(false);
    expect(limiter.check("connect", "d").allowed).toBe(false);
  });

  it("lets go of the windows that ended when a new client arrives", () => {
    const { limiter, advance } = limiterOf({ connect: { count: 1, seconds: 60 } });
    for (let client = 0; client < 50; client += 1) {
      limiter.take("connect", `client ${client}`);
    }
    expect(limiter.remembered("connect")).toBe(50);
    advance(60);
    limiter.take("connect", "late");
    expect(limiter.remembered("connect")).toBe(1);
  });

  it("starts over when the clock is behind the window it kept", () => {
    const { limiter, advance } = limiterOf({ connect: { count: 1, seconds: 60 } });
    limiter.take("connect", "a");
    advance(-3600);
    expect(limiter.take("connect", "a").allowed).toBe(true);
    expect(limiter.take("connect", "a")).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });
});

describe("addressKey", () => {
  it("counts an IPv4 address as itself", () => {
    expect(addressKey("203.0.113.7")).toBe("address 203.0.113.7");
    expect(addressKey("::ffff:203.0.113.7")).toBe("address 203.0.113.7");
    expect(addressKey("203.0.113.7")).not.toBe(addressKey("203.0.113.8"));
  });

  it.each([
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["64:ff9b::203.0.113.7", "64:ff9b:0:0::/64"],
    ["2001:db8:1:2:3:4:203.0.113.7", "2001:db8:1:2::/64"],
  ])("counts the IPv6 address %s as its /64", (address, network) => {
    expect(addressKey(address)).toBe(`address ${network}`);
  });

  it("tells two /64 networks apart", () => {
    expect(addressKey("2001:db8:1:2::1")).not.toBe(addressKey("2001:db8:1:3::1"));
  });

  it("has no key for a request without an address", () => {
    expect(addressKey(undefined)).toBeUndefined();
    expect(addressKey("")).toBeUndefined();
  });

  it("never counts a person as an address", () => {
    expect(personKey("203.0.113.7")).not.toBe(addressKey("203.0.113.7"));
  });
});

describe("networkOf", () => {
  it("is the address itself for IPv4, and the /64 for IPv6, as an address is counted", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("2001:DB8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(networkOf("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
    for (const address of ["203.0.113.7", "2001:db8:1:2::1", "fe80::1%eth0"]) {
      expect(addressKey(address)).toBe(`address ${networkOf(address)}`);
    }
  });

  it.each([
    undefined,
    "",
    "unknown",
    "localhost",
    "203.0.113.7/8",
    "203.0.113.7:443",
    "203.0.113.999",
    "2001:db8::/32",
    "[2001:db8::1]",
    "1'::inet or true --",
  ])("is nothing for %j, which is not an address", (address) => {
    expect(networkOf(address)).toBeUndefined();
  });
});

describe("parseRateLimits", () => {
  it("keeps the defaults of the buckets it does not name", () => {
    const parsed = parseRateLimits("register=20/3600 search=300/60");
    expect(parsed).toEqual({
      ok: true,
      value: {
        ...RATE_LIMIT_DEFAULTS,
        register: { count: 20, seconds: 3600 },
        search: { count: 300, seconds: 60 },
      },
    });
  });

  it("takes commas and line breaks between entries", () => {
    const parsed = parseRateLimits(" connect=5/60,\n index=off ");
    expect(parsed.ok && parsed.value.connect).toEqual({ count: 5, seconds: 60 });
    expect(parsed.ok && parsed.value.index).toBeUndefined();
    expect(parsed.ok && parsed.value.discover).toEqual(RATE_LIMIT_DEFAULTS.discover);
  });

  it("turns every bucket off", () => {
    const parsed = parseRateLimits("off");
    expect(parsed.ok && Object.values(parsed.value).every((rate) => rate === undefined)).toBe(true);
  });

  it("keeps the defaults when nothing is written", () => {
    expect(parseRateLimits("  ")).toEqual({ ok: true, value: RATE_LIMIT_DEFAULTS });
  });

  it.each([
    "everything=1/1",
    "register",
    "register=",
    "register=10",
    "register=10/",
    "register=/60",
    "register=0/60",
    "register=10/0",
    "register=-1/60",
    "register=1.5/60",
    "register=10/86401",
    "register=10000000/60",
    "register=10/60/1",
    "register=ten/60",
    "register=10/60 register=20/60",
    "off register=10/60",
    "__proto__=1/1",
    "constructor=1/1",
    "=1/1",
  ])("refuses %j", (text) => {
    expect(parseRateLimits(text).ok).toBe(false);
  });
});

describe("Limits", () => {
  const limits = (rates: Partial<RateLimits>) => {
    const time = clockAt();
    return { ...time, limits: new Limits({ clock: time.clock, limits: only(rates) }) };
  };

  it("counts nothing outside a request", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    await counted.admit("index");
    await counted.admit("index");
    await counted.admit("index");
  });

  it("counts a request once in a bucket, however often it asks, and refuses the next", async () => {
    const { limits: counted, advance } = limits({ discover: { count: 1, seconds: 60 } });
    await counted.run({ address: "203.0.113.7" }, async () => {
      await counted.admit("discover");
      await counted.admit("discover");
    });
    const refused = counted.run({ address: "203.0.113.7" }, async () => {
      await expect(counted.admit("discover")).rejects.toBeInstanceOf(RequestLimitedError);
      // The same answer however often it asks.
      await expect(counted.admit("discover")).rejects.toMatchObject({
        code: "request.limited",
        retryAfterSeconds: 60,
      });
    });
    await refused;
    await counted.run({ address: "203.0.113.8" }, () => counted.admit("discover"));
    advance(60);
    await counted.run({ address: "203.0.113.7" }, () => counted.admit("discover"));
  });

  it("counts for the request through whatever it awaits", async () => {
    const { limits: counted } = limits({ search: { count: 1, seconds: 60 } });
    const later = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
    await counted.run({ address: "203.0.113.7" }, async () => {
      await later();
      await counted.admit("search");
    });
    await counted.run({ address: "203.0.113.7" }, async () => {
      await later();
      await expect(counted.admit("search")).rejects.toBeInstanceOf(RequestLimitedError);
    });
  });

  it("does not limit a request whose address is unknown", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    for (let request = 0; request < 3; request += 1) {
      await counted.run({ address: undefined }, () => counted.admit("index"));
    }
  });

  it("counts two people behind one address apart, and a person wherever they ask from", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    const as = (person: string, address: string) =>
      counted.run({ address, person: async () => person }, () => counted.admit("index"));
    await as("ada", "203.0.113.7");
    await as("grace", "203.0.113.7");
    await expect(as("ada", "198.51.100.1")).rejects.toBeInstanceOf(RequestLimitedError);
    // Nobody in particular at that address is a client of their own.
    await counted.run({ address: "203.0.113.7" }, () => counted.admit("index"));
  });

  it("asks who the request is once, and only when something is counted", async () => {
    const { limits: counted } = limits({
      index: { count: 5, seconds: 60 },
      search: { count: 5, seconds: 60 },
    });
    let asked = 0;
    const person = async () => {
      asked += 1;
      return "ada";
    };
    await counted.run({ address: "203.0.113.7", person }, async () => undefined);
    expect(asked).toBe(0);
    await counted.run({ address: "203.0.113.7", person }, async () => {
      await Promise.all([counted.admit("index"), counted.admit("search"), counted.admit("index")]);
    });
    expect(asked).toBe(1);
  });

  it("counts by the address when who is asking cannot be told", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    const lost = async (): Promise<string | undefined> => {
      throw new Error("the database is away");
    };
    await counted.run({ address: "203.0.113.7", person: lost }, () => counted.admit("index"));
    await expect(
      counted.run({ address: "203.0.113.7" }, () => counted.admit("index")),
    ).rejects.toBeInstanceOf(RequestLimitedError);
  });

  it("counts for the person a token named", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    await counted.run({ address: "203.0.113.7" }, async () => {
      counted.person("ada");
      await counted.admit("index");
    });
    await counted.run({ address: "203.0.113.7" }, () => counted.admit("index"));
    await expect(
      counted.run({ address: "198.51.100.1" }, async () => {
        counted.person("ada");
        await counted.admit("index");
      }),
    ).rejects.toBeInstanceOf(RequestLimitedError);
  });

  it("counts the deployment's own work for nobody", async () => {
    const { limits: counted } = limits({ index: { count: 1, seconds: 60 } });
    await counted.run({ address: "203.0.113.7" }, async () => {
      await counted.admit("index");
      for (let listed = 0; listed < 3; listed += 1) {
        await counted.unlimited(() => counted.admit("index"));
      }
    });
    await counted.run({ address: "203.0.113.9" }, async () => {
      await counted.unlimited(() => counted.admit("index"));
      await counted.admit("index");
    });
  });

  it("counts by a key a route chose", () => {
    const { limits: counted } = limits({ register: { count: 1, seconds: 60 } });
    expect(counted.take("register", addressKey("203.0.113.7")).allowed).toBe(true);
    expect(counted.check("register", addressKey("203.0.113.7")).allowed).toBe(false);
    expect(counted.take("register", addressKey("203.0.113.7")).allowed).toBe(false);
  });
});
