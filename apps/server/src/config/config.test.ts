import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONSENT_REGIONS } from "../http/consent-regions.js";
import { RATE_LIMIT_DEFAULTS } from "../limits/limits.js";
import { ConfigError, loadConfig, loadIndexLimits } from "./config.js";

const DATABASE_URL = "postgres://user:not-a-real-password@db.internal:5432/skillcdn";
const noFiles = (): string => {
  throw new Error("no file expected");
};

type Variables = Readonly<Record<string, string | undefined>>;
/** The configuration of a deployment with these variables and a database, which every one needs. */
const load = (variables: Variables = {}, readFile: (path: string) => string = noFiles) =>
  loadConfig({ DATABASE_URL, ...variables }, readFile);

/** What is wrong with these variables, beside a database that is right. */
function problemsOf(variables: Variables, readFile?: (path: string) => string): ConfigError {
  try {
    load(variables, readFile);
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the configuration to be rejected");
}

/** The variables that are wrong. */
const wrongOf = (variables: Variables): string[] =>
  problemsOf(variables)
    .problems.map((problem) => problem.split(":")[0] ?? "")
    .sort();

/** Each of these values of a variable is refused, and it alone is what is said to be wrong. */
function expectRefused(name: string, values: readonly string[], beside: Variables = {}): void {
  for (const value of values) {
    expect(wrongOf({ ...beside, [name]: value }), `${name}=${JSON.stringify(value)}`).toEqual([
      name,
    ]);
  }
}

describe("loadConfig", () => {
  it("needs only a database and fills in safe defaults", () => {
    const config = load();
    expect(config).toMatchObject({
      environment: "production",
      logLevel: "info",
      http: { host: "0.0.0.0", port: 11188, shutdownGraceMs: 20_000 },
      database: { url: DATABASE_URL, poolMax: 10 },
      github: { apiUrl: "https://api.github.com", token: undefined },
      mounts: { repoTtlMs: 60_000, refTtlMs: 60_000 },
    });
    expect(config.indexing.waitMs).toBe(20_000);
    expect(config.indexing.limits.maxIndexedFiles).toBeGreaterThan(0);
  });

  it("takes the release the build names, and refuses what is not a version (ADR-0133)", () => {
    const versionOf = (value: string | undefined) => load({ SERVER_VERSION: value }).version;
    // A build that was told none, and one whose argument came out empty.
    expect(versionOf(undefined)).toBe("0.0.0");
    expect(versionOf("")).toBe("0.0.0");
    expect(versionOf("1.2.3")).toBe("1.2.3");
    expect(versionOf("1.2.3-4-gabc1234")).toBe("1.2.3-4-gabc1234");
    expect(versionOf("1.2.3+abc1234")).toBe("1.2.3+abc1234");

    // It goes into a header: nothing that is not a version, and no second line.
    const lineBreak = String.fromCodePoint(13, 10);
    for (const not of ["v1.2.3", "1.2", "latest", "1.2.3 (ours)", `1.2.3${lineBreak}x-added: 1`]) {
      expect(problemsOf({ SERVER_VERSION: not }).problems).toEqual([
        "SERVER_VERSION: must be a version such as 1.2.3",
      ]);
    }
  });

  it("takes what the image was built as from the file the image names (ADR-0134)", () => {
    const file = "/app/version";
    const read = (content: string) => (path: string) => {
      expect(path).toBe(file);
      return content;
    };
    const built = { SERVER_VERSION_FILE: file };
    expect(load(built, read("1.2.3+abc1234\n")).version).toBe("1.2.3+abc1234");
    expect(load(built, read("1.2.3\n")).version).toBe("1.2.3");
    // A file that says nothing is a build that was told nothing.
    expect(load(built, read("\n")).version).toBe("0.0.0");
    expect(load({ SERVER_VERSION_FILE: "" }).version).toBe("0.0.0");

    // A version the deployment names is said instead, and the file is not read.
    expect(load({ ...built, SERVER_VERSION: "0.0.0" }).version).toBe("0.0.0");
    expect(load({ ...built, SERVER_VERSION: "" }, read("1.2.3\n")).version).toBe("1.2.3");

    // What the file holds is refused like a variable, and a file that is not there is named.
    expect(problemsOf(built, read("latest\n")).problems).toEqual([
      "SERVER_VERSION: must be a version such as 1.2.3",
    ]);
    expect(problemsOf(built).problems).toEqual([`SERVER_VERSION_FILE: cannot read ${file}`]);
  });

  it("reads overrides and treats empty variables as unset", () => {
    const config = load({
      NODE_ENV: "development",
      PORT: "9090",
      LOG_LEVEL: "",
      GITHUB_TOKEN: "",
      GITHUB_API_URL: "https://github.example.test/api/v3",
      INDEX_WAIT_MS: "0",
    });
    expect(config.http.port).toBe(9090);
    expect(config.logLevel).toBe("info");
    expect(config.github).toEqual({
      apiUrl: "https://github.example.test/api/v3",
      token: undefined,
    });
    expect(config.indexing.waitMs).toBe(0);
  });

  it("trusts no proxy unless told to", () => {
    expect(load().http).toMatchObject({
      keepAliveMs: 65_000,
      requestTimeoutMs: 60_000,
      accessLog: true,
      trustedProxies: [],
      clientIpHeader: "x-forwarded-for",
      requestIdHeader: "x-request-id",
    });
  });

  it("reads the reverse-proxy settings", () => {
    const config = load({
      TRUSTED_PROXIES: "127.0.0.1, 10.0.0.0/8,::1/128,",
      CLIENT_IP_HEADER: "X-Real-IP",
      REQUEST_ID_HEADER: "X-Trace-Id",
      ACCESS_LOG: "false",
      HTTP_KEEP_ALIVE_SECONDS: "620",
    });
    expect(config.http).toMatchObject({
      keepAliveMs: 620_000,
      accessLog: false,
      clientIpHeader: "x-real-ip",
      requestIdHeader: "x-trace-id",
      trustedProxies: [
        { address: "127.0.0.1", prefix: 32, family: "ipv4" },
        { address: "10.0.0.0", prefix: 8, family: "ipv4" },
        { address: "::1", prefix: 128, family: "ipv6" },
      ],
    });
  });

  it("rejects proxies that are not networks and headers that are not names", () => {
    expect(
      wrongOf({
        TRUSTED_PROXIES: "10.0.0.0/8, proxy.internal",
        CLIENT_IP_HEADER: "x forwarded for",
        ACCESS_LOG: "yes",
      }),
    ).toEqual(["ACCESS_LOG", "CLIENT_IP_HEADER", "TRUSTED_PROXIES"]);
  });

  it("limits each client by the defaults unless told otherwise", () => {
    expect(load().rateLimits).toEqual(RATE_LIMIT_DEFAULTS);
    expect(load({ RATE_LIMITS: "" }).rateLimits).toEqual(RATE_LIMIT_DEFAULTS);
    const changed = load({ RATE_LIMITS: "register=20/3600 search=300/60 index=off" }).rateLimits;
    expect(changed).toEqual({
      ...RATE_LIMIT_DEFAULTS,
      register: { count: 20, seconds: 3600 },
      search: { count: 300, seconds: 60 },
      index: undefined,
    });
  });

  it("names the buckets there are, for whoever misspelled one", () => {
    const { problems } = problemsOf({ RATE_LIMITS: "serach=1/60" });
    expect(problems).toEqual([expect.stringMatching(/^RATE_LIMITS: .*register, connect/)]);
  });

  it("reads the admin token, which must be long enough not to be guessed", () => {
    expect(load().admin.token).toBeUndefined();
    const token = "a".repeat(32);
    expect(load({ ADMIN_TOKEN: token }).admin.token).toBe(token);
    expect(problemsOf({ ADMIN_TOKEN: "short" }).problems).toEqual([
      "ADMIN_TOKEN: must be at least 32 characters",
    ]);
    expect(load({ ADMIN_TOKEN_FILE: "/run/secrets/admin" }, () => `${token}\n`).admin.token).toBe(
      token,
    );
  });

  it("reads the port of the admin API's own listener, which is another than the main one", () => {
    expect(load().admin.port).toBeUndefined();
    expect(load({ ADMIN_PORT: "11187" }).admin.port).toBe(11187);
    // An empty value is not set, as everywhere: one listener.
    expect(load({ ADMIN_PORT: "" }).admin.port).toBeUndefined();
    expect(problemsOf({ ADMIN_PORT: "11188" }).problems).toEqual([
      "ADMIN_PORT: must be another port than PORT",
    ]);
    expect(problemsOf({ PORT: "9090", ADMIN_PORT: "9090" }).problems).toEqual([
      "ADMIN_PORT: must be another port than PORT",
    ]);
    expectRefused("ADMIN_PORT", ["0", "65536", "eleven"]);
  });

  it("keeps an event of the audit record a year, or as long as it is told, or always", () => {
    expect(load().audit.retentionMs).toBe(365 * 86_400_000);
    expect(load({ AUDIT_RETENTION_DAYS: "30" }).audit.retentionMs).toBe(30 * 86_400_000);
    // Zero removes nothing: an event is kept until someone removes it by hand.
    expect(load({ AUDIT_RETENTION_DAYS: "0" }).audit.retentionMs).toBe(0);
    expectRefused("AUDIT_RETENTION_DAYS", ["-1", "3651", "a year"]);
  });

  it("reads the indexing limits on their own, for the role that needs nothing else", () => {
    expect(loadIndexLimits({})).toEqual(load().indexing.limits);
    expect(loadIndexLimits({ INDEX_MAX_FILES: "5", DATABASE_URL: "" })).toMatchObject({
      maxIndexedFiles: 5,
    });
    expect(() => loadIndexLimits({ INDEX_MAX_FILES: "many" })).toThrow(ConfigError);
  });

  it("reads where the web UI is and what the public origin is, with no default origin", () => {
    // No installation is described as another: without PUBLIC_URL, pages follow the request.
    expect(load().web).toMatchObject({
      root: undefined,
      publicUrl: undefined,
    });
    expect(load({ NODE_ENV: "development" }).web.publicUrl).toBe(undefined);
    const config = load({ WEB_ROOT: "/app/web", PUBLIC_URL: "https://Skills.Example.com/" });
    expect(config.web).toMatchObject({ root: "/app/web", publicUrl: "https://skills.example.com" });
    expectRefused("PUBLIC_URL", [
      "skills.example.com",
      "ftp://skills.example.com",
      "https://skills.example.com/app",
      "https://skills.example.com/?x=1",
      "https://user@skills.example.com",
      "https://:secret@skills.example.com",
    ]);
  });

  it("bounds the time of one indexing, ten minutes unless told otherwise (ADR-0159)", () => {
    expect(load().indexing.timeoutMs).toBe(600_000);
    expect(load({ INDEX_TIMEOUT_SECONDS: "90" }).indexing.timeoutMs).toBe(90_000);
    expectRefused("INDEX_TIMEOUT_SECONDS", ["0", "9", "86401", "soon"]);
  });

  it("draws a few social previews at once unless told otherwise (ADR-0157)", () => {
    expect(load().web.socialConcurrency).toBe(2);
    expect(load({ SOCIAL_CARD_CONCURRENCY: "6" }).web.socialConcurrency).toBe(6);
    expectRefused("SOCIAL_CARD_CONCURRENCY", ["0", "65", "two"]);
  });

  it("serves packs from a directory of its own only when one is named", () => {
    expect(load().packs).toBeUndefined();
    expect(load({ PACKS_DIR: "/srv/packs" }).packs).toEqual({
      root: "/srv/packs",
      access: "public",
    });
    // An empty value is no value, as for every variable.
    expect(load({ PACKS_DIR: "" }).packs).toBeUndefined();
    // Read with a token only where the deployment says so, and by no other word (ADR-0088).
    expect(load({ PACKS_DIR: "/srv/packs", PACKS_ACCESS: "token" }).packs).toEqual({
      root: "/srv/packs",
      access: "token",
    });
    expectRefused("PACKS_ACCESS", ["private"], { PACKS_DIR: "/srv/packs" });
  });

  it("reads repositories from the git host unless told there is none, which takes a directory of packs and no landing (ADR-0168)", () => {
    expect(load().gitHosts).toEqual(["gh"]);
    expect(load({ GIT_HOSTS: "gh" }).gitHosts).toEqual(["gh"]);
    const without = load({ GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" });
    expect(without.gitHosts).toEqual([]);
    expect(without.auth).toBeUndefined();
    // No landing, said or not: the browse page is the front page.
    expect(without.web.tags.landingSections).toEqual([]);
    expect(
      load({ GIT_HOSTS: "none", PACKS_DIR: "/srv/packs", LANDING_SECTIONS: "none" }).web.tags
        .landingSections,
    ).toEqual([]);
    expect(problemsOf({ GIT_HOSTS: "none" }).problems).toEqual([
      "PACKS_DIR: required when GIT_HOSTS is none: without a git host, the packs of a directory are all the deployment serves",
    ]);
    expect(
      problemsOf({ GIT_HOSTS: "none", PACKS_DIR: "/srv/packs", LANDING_SECTIONS: "packs,faq" })
        .problems,
    ).toEqual([
      "LANDING_SECTIONS: must be none or unset when GIT_HOSTS is none: the landing presents the reference packs, which are read from a git host",
    ]);
    expectRefused("GIT_HOSTS", ["gitlab"]);
  });

  it("lets a page of any origin read a deployment with a git host under any name, and none one without, unless told otherwise (ADR-0177)", () => {
    const hostless = { GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" };
    expect(load().http).toMatchObject({
      corsOrigins: "*",
      hostNames: undefined,
    });
    // A public URL alone does not make a deployment with a git host keep to its name.
    expect(load({ PUBLIC_URL: "https://skills.example.com" }).http.hostNames).toBeUndefined();
    expect(load(hostless).http).toMatchObject({ corsOrigins: [], hostNames: [] });
    // The names of an installation without a git host: that of its URL, and those it is given.
    expect(
      load({
        ...hostless,
        PUBLIC_URL: "http://packs.example:11188",
        ALLOWED_HOSTS: "Shelf, shelf.lab.example",
        CORS_ORIGINS: "https://App.Example/, http://10.0.0.7:8080",
      }).http,
    ).toMatchObject({
      corsOrigins: ["https://app.example", "http://10.0.0.7:8080"],
      hostNames: ["packs.example", "shelf", "shelf.lab.example"],
    });
    expect(load({ ...hostless, CORS_ORIGINS: "*" }).http.corsOrigins).toBe("*");
    // Either may be said where there is a git host as well.
    expect(
      load({
        PUBLIC_URL: "https://skills.example.com",
        CORS_ORIGINS: "none",
        ALLOWED_HOSTS: "skills.internal",
      }).http,
    ).toMatchObject({ corsOrigins: [], hostNames: ["skills.example.com", "skills.internal"] });
    // Empty is unset, as for every variable.
    expect(load({ ...hostless, CORS_ORIGINS: "", ALLOWED_HOSTS: "" }).http).toMatchObject({
      corsOrigins: [],
      hostNames: [],
    });

    expect(
      problemsOf({
        ...hostless,
        CORS_ORIGINS: "https://app.example/path",
        ALLOWED_HOSTS: "https://packs.example",
      }).problems,
    ).toEqual([
      "CORS_ORIGINS: must be *, none, or a list of origins such as https://app.example: a scheme, a host and perhaps a port",
      "ALLOWED_HOSTS: must be a list of host names such as packs.example: letters, digits, hyphens and dots, with no scheme and no port",
    ]);
  });

  it("takes published packs only where it is turned on, with a directory and the operator's token", () => {
    const ADMIN_TOKEN = "an-operator-token-of-enough-length";
    const base = { PACKS_DIR: "/srv/packs", ADMIN_TOKEN };
    expect(load(base).packs?.publish).toBeUndefined();
    expect(load({ ...base, PACKS_PUBLISH: "off" }).packs?.publish).toBeUndefined();
    expect(load({ ...base, PACKS_PUBLISH: "on" }).packs?.publish).toEqual({
      maxBytes: 1024 ** 3,
      maxFileBytes: 256 * 1024 ** 2,
      maxFiles: 20_000,
      keep: 3,
      timeoutMs: 900_000,
      recordMs: 365 * 86_400_000,
    });
    expect(
      load({
        ...base,
        PACKS_PUBLISH: "on",
        PACKS_PUBLISH_MAX_BYTES: String(32 * 1024 ** 3),
        PACKS_PUBLISH_MAX_FILE_BYTES: "4096",
        PACKS_PUBLISH_MAX_FILES: "10",
        PACKS_PUBLISH_KEEP: "0",
        PACKS_PUBLISH_TIMEOUT_SECONDS: "3600",
        PACKS_PUBLISH_RECORD_DAYS: "0",
      }).packs?.publish,
    ).toEqual({
      maxBytes: 32 * 1024 ** 3,
      maxFileBytes: 4096,
      maxFiles: 10,
      keep: 0,
      timeoutMs: 3_600_000,
      // Zero days keeps every row.
      recordMs: undefined,
    });
    expect(problemsOf({ ADMIN_TOKEN, PACKS_PUBLISH: "on" }).problems).toEqual([
      "PACKS_PUBLISH: needs PACKS_DIR, the directory packs are published to",
    ]);
    expect(problemsOf({ PACKS_DIR: "/srv/packs", PACKS_PUBLISH: "on" }).problems).toEqual([
      "PACKS_PUBLISH: needs ADMIN_TOKEN, which makes the tokens that publish",
    ]);
    for (const [name, value] of [
      ["PACKS_PUBLISH", "yes"],
      ["PACKS_PUBLISH_MAX_BYTES", "1024"],
      ["PACKS_PUBLISH_MAX_FILES", "0"],
      ["PACKS_PUBLISH_KEEP", "101"],
      ["PACKS_PUBLISH_TIMEOUT_SECONDS", "30"],
    ] as const) {
      expectRefused(name, [value], base);
    }
  });

  it("looks ahead of requests at what the operator lists, and keeps an unread index a month, unless told otherwise", () => {
    const { ahead, retentionMs } = load().indexing;
    expect(ahead).toEqual({ scope: "listed", intervalMs: 15 * 60_000, limit: 50 });
    expect(retentionMs).toBe(30 * 86_400_000);
    const set = load({
      INDEX_AHEAD: "packs",
      INDEX_AHEAD_MINUTES: "5",
      INDEX_AHEAD_LIMIT: "200",
      INDEX_RETENTION_DAYS: "0",
    }).indexing;
    expect(set.ahead).toEqual({ scope: "packs", intervalMs: 5 * 60_000, limit: 200 });
    // Zero keeps every index.
    expect(set.retentionMs).toBe(0);
    expectRefused("INDEX_AHEAD", ["everything"]);
  });

  it("keeps so many indexes no ref holds and holds so much index, unless told otherwise or told no bound", () => {
    const { keep, capacityBytes } = load().indexing;
    expect(keep).toEqual({ perRepository: 10, perAccount: 50 });
    expect(capacityBytes).toBe(4 * 1024 ** 3);
    const set = load({
      INDEX_KEEP_PER_REPOSITORY: "3",
      INDEX_KEEP_PER_ACCOUNT: "0",
      INDEX_CAPACITY_BYTES: "1073741824",
    }).indexing;
    // Zero is no bound.
    expect(set.keep).toEqual({ perRepository: 3, perAccount: 0 });
    expect(set.capacityBytes).toBe(1024 ** 3);
    expect(load({ INDEX_CAPACITY_BYTES: "0" }).indexing.capacityBytes).toBe(0);
    expectRefused("INDEX_KEEP_PER_REPOSITORY", ["-1", "ten", "1.5"]);
    expectRefused("INDEX_KEEP_PER_ACCOUNT", ["-1", "many"]);
    expectRefused("INDEX_CAPACITY_BYTES", ["-1", "4GiB"]);
  });

  it("takes the deployment's own pages and contact, each only when set", () => {
    const none = load().web.tags;
    expect([none.termsUrl, none.privacyUrl, none.contactEmail]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const config = load({
      TERMS_URL: "https://skills.example.com/terms",
      PRIVACY_URL: "https://skills.example.com/privacy",
      CONTACT_EMAIL: "content@skills.example.com",
    });
    expect(config.web.tags).toMatchObject({
      termsUrl: "https://skills.example.com/terms",
      privacyUrl: "https://skills.example.com/privacy",
      contactEmail: "content@skills.example.com",
    });
    expectRefused("TERMS_URL", ["skills.example.com/terms"]);
    expectRefused("PRIVACY_URL", ["ftp://skills.example.com/privacy"]);
    expectRefused("CONTACT_EMAIL", ["not an address", "<content@skills.example.com>"]);
  });

  it("takes the tags for search consoles and analytics, and refuses what is not one", () => {
    expect(load().web.tags).toMatchObject({
      googleSiteVerification: undefined,
      googleAnalyticsId: undefined,
    });
    expect(
      load({ GOOGLE_SITE_VERIFICATION: "abc_DEF-123", GOOGLE_ANALYTICS_ID: "G-ABC123XYZ" }).web
        .tags,
    ).toMatchObject({ googleSiteVerification: "abc_DEF-123", googleAnalyticsId: "G-ABC123XYZ" });
    expectRefused("GOOGLE_SITE_VERIFICATION", ['<meta content="x">']);
    expectRefused("GOOGLE_ANALYTICS_ID", ["UA-12345-1", "G-abc"]);
  });

  it("takes the token an app directory proves the hostname with, and refuses what is not one", () => {
    expect(load().openaiAppsChallenge).toBeUndefined();
    expect(load({ OPENAI_APPS_CHALLENGE: "oa-challenge_1.2~3+/=" }).openaiAppsChallenge).toBe(
      "oa-challenge_1.2~3+/=",
    );
    // It is answered as it stands, so it is one line of visible ASCII and no longer than a
    // token is: nothing that would end the line, or read as more than a token.
    expectRefused("OPENAI_APPS_CHALLENGE", [
      "two tokens",
      "token\n",
      "token\tmore",
      `caf${String.fromCodePoint(0xe9)}`,
      "a".repeat(513),
    ]);
  });

  it("takes where a security report goes, and refuses what is no contact", () => {
    expect(load().securityContact).toBeUndefined();
    expect(load({ SECURITY_CONTACT: "mailto:security@example.com" }).securityContact).toEqual({
      contacts: ["mailto:security@example.com"],
      policy: undefined,
    });
    expect(
      load({
        SECURITY_CONTACT: "https://example.com/security, mailto:security@example.com",
        SECURITY_POLICY: "https://example.com/policy",
      }).securityContact,
    ).toEqual({
      contacts: ["https://example.com/security", "mailto:security@example.com"],
      policy: "https://example.com/policy",
    });
    // Each line of the file is written from these as they stand: a link over TLS or an address
    // to write to, and nothing that would be read as more than one.
    expect(problemsOf({ SECURITY_CONTACT: "security@example.com" }).problems).toEqual([
      "SECURITY_CONTACT: must be at most 10 URIs separated by commas, each beginning with mailto: or https://, such as mailto:security@example.com,https://example.com/security",
    ]);
    expectRefused("SECURITY_CONTACT", [
      "http://example.com/security",
      "tel:+1-201-555-0123",
      "mailto:security@example.com,example.com",
      `mailto:security@example.com${String.fromCodePoint(10)}Contact: mailto:other@example.org`,
    ]);
    const contact = { SECURITY_CONTACT: "mailto:security@example.com" };
    expect(
      problemsOf({ ...contact, SECURITY_POLICY: "http://example.com/policy" }).problems,
    ).toEqual([
      "SECURITY_POLICY: must be one URI beginning with https://, such as https://example.com/security",
    ]);
    expectRefused(
      "SECURITY_POLICY",
      ["mailto:security@example.com", "example.com/policy"],
      contact,
    );
    // A policy alone would be said nowhere: the file is not there without a contact.
    expect(problemsOf({ SECURITY_POLICY: "https://example.com/policy" }).problems).toEqual([
      "SECURITY_POLICY: read only with SECURITY_CONTACT",
    ]);
  });

  it("keeps the answers of the search across packs, bounds it, and lists the terms and the sections of the front page", () => {
    const plain = load();
    expect(plain.hub).toMatchObject({
      parts: 200,
      cacheMs: 300_000,
      cacheEntries: 1000,
      concurrency: 8,
      sitemapTerms: [],
    });
    expect(plain.web.tags.landingSections).toBeUndefined();
    expect(plain.web.tags.consoleUrl).toBeUndefined();
    expect(plain.web.tags.cliInstall).toBeUndefined();
    const set = load({
      HUB_SEARCH_PARTS: "0",
      SEARCH_CACHE_SECONDS: "0",
      SEARCH_CACHE_ENTRIES: "10",
      SEARCH_CONCURRENCY: "2",
      SEARCH_SITEMAP_TERMS: " card  news , decks,,decks",
      LANDING_SECTIONS: "faq, packs",
      CONSOLE_URL: "https://console.example",
      CLI_INSTALL: "npm install -g @skillcdn/cli --registry https://npm.intra.example",
    });
    expect(set.hub).toMatchObject({
      // Every section compared, as before the parts (ADR-0092).
      parts: 0,
      cacheMs: 0,
      cacheEntries: 10,
      concurrency: 2,
      sitemapTerms: ["card news", "decks"],
    });
    expect(set.web.tags.landingSections).toEqual(["packs", "faq"]);
    expect(set.web.tags.consoleUrl).toBe("https://console.example");
    // The line that installs the command, where it is not the registry's (ADR-0191): one line
    // a person reads, and nothing else.
    expect(set.web.tags.cliInstall).toBe(
      "npm install -g @skillcdn/cli --registry https://npm.intra.example",
    );
    expectRefused("CLI_INSTALL", [
      "npm install -g one\nrm -rf two",
      " npm install -g @skillcdn/cli",
      "npm install -g @skillcdn/cli ",
      "y".repeat(201),
      "npm install\u202e -g @skillcdn/cli",
    ]);
    expect(load({ CLI_INSTALL: "y".repeat(200) }).web.tags.cliInstall).toBe("y".repeat(200));
    expectRefused("CONSOLE_URL", ["console.example"]);
    expect(load({ LANDING_SECTIONS: "none" }).web.tags.landingSections).toEqual([]);
    // The rule names every section there is, so that it cannot fall behind the list.
    expect(problemsOf({ LANDING_SECTIONS: "packs,hero" }).problems).toEqual([
      "LANDING_SECTIONS: must be none or a list of sections: agents, organizations, showcase, console, packs, steps, builders, faq, cta",
    ]);
    expectRefused("SEARCH_CONCURRENCY", ["0"]);
    expectRefused("HUB_SEARCH_PARTS", ["-1"]);
  });

  it("reads where a proxy names the visitor's region, and where analytics ask first", () => {
    const plain = load();
    expect(plain.http.clientCountryHeader).toBeUndefined();
    expect(plain.http.clientRegionHeader).toBeUndefined();
    expect(plain.http.clientCityHeader).toBeUndefined();
    expect(plain.web.tags.analyticsConsentRegions).toEqual(DEFAULT_CONSENT_REGIONS);
    const placed = load({
      CLIENT_COUNTRY_HEADER: "X-Country",
      CLIENT_REGION_HEADER: "X-Region",
      CLIENT_CITY_HEADER: "X-City",
      ANALYTICS_CONSENT_REGIONS: "de, fr, us-ca",
    });
    expect(placed.http.clientCountryHeader).toBe("x-country");
    expect(placed.http.clientRegionHeader).toBe("x-region");
    expect(placed.http.clientCityHeader).toBe("x-city");
    expect(placed.web.tags.analyticsConsentRegions).toEqual(["DE", "FR", "US-CA"]);
    expect(load({ ANALYTICS_CONSENT_REGIONS: "*" }).web.tags.analyticsConsentRegions).toBe("*");
    expect(load({ ANALYTICS_CONSENT_REGIONS: "none" }).web.tags.analyticsConsentRegions).toEqual(
      [],
    );
    expect(
      wrongOf({
        CLIENT_COUNTRY_HEADER: "x country",
        CLIENT_REGION_HEADER: "x:region",
        CLIENT_CITY_HEADER: "x_city",
        ANALYTICS_CONSENT_REGIONS: "Germany",
      }),
    ).toEqual([
      "ANALYTICS_CONSENT_REGIONS",
      "CLIENT_CITY_HEADER",
      "CLIENT_COUNTRY_HEADER",
      "CLIENT_REGION_HEADER",
    ]);
  });

  it("counts usage unless told not to, and keys client hashes from a secret when given one", () => {
    expect(load().stats).toEqual({
      enabled: true,
      flushMs: 15_000,
      hashSecret: undefined,
    });
    expect(load({ USAGE_STATS: "false", USAGE_STATS_FLUSH_SECONDS: "60" }).stats).toMatchObject({
      enabled: false,
      flushMs: 60_000,
    });
    const secret = "s".repeat(32);
    expect(load({ USAGE_HASH_SECRET: secret }).stats.hashSecret).toBe(secret);
    expect(
      load({ USAGE_HASH_SECRET_FILE: "/run/secrets/usage" }, () => `${secret}\n`).stats.hashSecret,
    ).toBe(secret);
    expect(problemsOf({ USAGE_HASH_SECRET: "short" }).problems).toEqual([
      "USAGE_HASH_SECRET: must be at least 32 characters",
    ]);
  });

  it("reads secrets from files", () => {
    const files: Record<string, string> = {
      "/run/secrets/db": `${DATABASE_URL}\n`,
      "/run/secrets/gh": "token-from-file\n",
    };
    const config = load(
      {
        DATABASE_URL: undefined,
        DATABASE_URL_FILE: "/run/secrets/db",
        GITHUB_TOKEN_FILE: "/run/secrets/gh",
      },
      (path) => {
        const content = files[path];
        if (content === undefined) {
          throw new Error("ENOENT");
        }
        return content;
      },
    );
    expect(config.database.url).toBe(DATABASE_URL);
    expect(config.github.token).toBe("token-from-file");
  });

  it("rejects a variable that is given both ways, and a secret file it cannot read", () => {
    expect(problemsOf({ DATABASE_URL_FILE: "/run/secrets/db" }).problems).toContain(
      "DATABASE_URL and DATABASE_URL_FILE are both set; use one",
    );
    expect(
      problemsOf({ GITHUB_TOKEN_FILE: "/missing" }, () => {
        throw new Error("ENOENT");
      }).problems,
    ).toContain("GITHUB_TOKEN_FILE: cannot read /missing");
  });

  it("lists every problem at once, by variable name", () => {
    const wrong = {
      DATABASE_URL: undefined,
      PORT: "eighty",
      NODE_ENV: "staging",
      REF_TTL_SECONDS: "-1",
    };
    expect(wrongOf(wrong)).toEqual(["DATABASE_URL", "NODE_ENV", "PORT", "REF_TTL_SECONDS"]);
    expect(problemsOf(wrong).problems).toContain("DATABASE_URL: required");
  });

  it("never repeats a value in an error message", () => {
    const error = problemsOf({
      DATABASE_URL: "mysql://user:hunter2-secret@db/skillcdn",
      GITHUB_API_URL: "ftp://hunter2-secret.example.test",
    });
    expect(error.message).not.toContain("hunter2-secret");
    expect(error.message).toContain("DATABASE_URL");
    expect(error.message).toContain("GITHUB_API_URL");
  });
});

describe("signing in", () => {
  // Made here and thrown away: no key, however useless, is committed.
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  }) as string;
  const signIn = {
    PUBLIC_URL: "https://skills.example.test",
    GITHUB_APP_ID: "123456",
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_CLIENT_ID: "Iv23liExampleClientId",
    GITHUB_APP_CLIENT_SECRET: "client-secret-of-the-app",
    AUTH_SECRET: "an-auth-secret-of-at-least-32-characters",
  };

  it("is off until it is configured, and then has safe lifetimes", () => {
    expect(load().auth).toBeUndefined();
    const { auth } = load(signIn);
    expect(auth).toEqual({
      github: {
        appId: "123456",
        privateKey,
        clientId: "Iv23liExampleClientId",
        clientSecret: "client-secret-of-the-app",
        webUrl: undefined,
        webhookSecret: undefined,
      },
      secret: "an-auth-secret-of-at-least-32-characters",
      sessionTtlMs: 30 * 86_400_000,
      sessionHistoryMs: 90 * 86_400_000,
      accessTokenTtlMs: 3_600_000,
      refreshTokenTtlMs: 30 * 86_400_000,
      permissionTtlMs: 60_000,
    });
  });

  it("reads the lifetimes and where people use the git host", () => {
    const { auth } = load({
      ...signIn,
      GITHUB_WEB_URL: "https://github.example.test/",
      SESSION_TTL_DAYS: "7",
      SESSION_HISTORY_DAYS: "0",
      ACCESS_TOKEN_TTL_SECONDS: "600",
      REFRESH_TOKEN_TTL_DAYS: "14",
      PERMISSION_TTL_SECONDS: "0",
    });
    expect(auth).toMatchObject({
      github: { webUrl: "https://github.example.test" },
      sessionTtlMs: 7 * 86_400_000,
      sessionHistoryMs: 0,
      accessTokenTtlMs: 600_000,
      refreshTokenTtlMs: 14 * 86_400_000,
      permissionTtlMs: 0,
    });
  });

  it("takes a key written on one line, and one read from a file", () => {
    const oneLine = privateKey.trim().replaceAll("\n", "\\n");
    expect(oneLine).not.toContain("\n");
    expect(load({ ...signIn, GITHUB_APP_PRIVATE_KEY: oneLine }).auth?.github.privateKey).toBe(
      privateKey.trim(),
    );
    const fromFile = load(
      {
        ...signIn,
        GITHUB_APP_PRIVATE_KEY: undefined,
        GITHUB_APP_PRIVATE_KEY_FILE: "/run/secrets/app-key",
      },
      (path) => (path === "/run/secrets/app-key" ? privateKey : noFiles()),
    );
    expect(fromFile.auth?.github.privateKey).toBe(privateKey.trim());
  });

  it("reads the secret of the app's webhook, with the app and not without it", () => {
    const secret = "a-webhook-secret-of-at-least-32-characters";
    expect(load({ ...signIn, GITHUB_APP_WEBHOOK_SECRET: secret }).auth?.github.webhookSecret).toBe(
      secret,
    );
    const fromFile = load(
      { ...signIn, GITHUB_APP_WEBHOOK_SECRET_FILE: "/run/secrets/webhook" },
      (path) => (path === "/run/secrets/webhook" ? `${secret}\n` : noFiles()),
    );
    expect(fromFile.auth?.github.webhookSecret).toBe(secret);

    const alone = problemsOf({ GITHUB_APP_WEBHOOK_SECRET: secret });
    expect(alone.problems).toEqual([
      "GITHUB_APP_WEBHOOK_SECRET: belongs to the app, and is read only with GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, AUTH_SECRET",
    ]);
    const short = problemsOf({ ...signIn, GITHUB_APP_WEBHOOK_SECRET: "hunter2" });
    expect(short.problems).toEqual(["GITHUB_APP_WEBHOOK_SECRET: must be at least 32 characters"]);
    expect(short.message).not.toContain("hunter2");
  });

  it("is not configured where there is no git host to sign in at (ADR-0168)", () => {
    const secret = "a-webhook-secret-of-at-least-32-characters";
    const refused = problemsOf({
      ...signIn,
      GITHUB_APP_WEBHOOK_SECRET: secret,
      GIT_HOSTS: "none",
      PACKS_DIR: "/srv/packs",
    });
    expect(refused.problems).toEqual([
      "GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, AUTH_SECRET, GITHUB_APP_WEBHOOK_SECRET: cannot be set when GIT_HOSTS is none: people sign in at a git host, and its events come from one",
    ]);
    expect(refused.message).not.toContain(signIn.AUTH_SECRET);
    // One setting of it is as much of a mistake as all of them.
    expect(
      problemsOf({ GIT_HOSTS: "none", PACKS_DIR: "/srv/packs", GITHUB_APP_ID: "123456" }).problems,
    ).toEqual([
      "GITHUB_APP_ID: cannot be set when GIT_HOSTS is none: people sign in at a git host, and its events come from one",
    ]);
  });

  it("wants all of it or none of it, and names what is missing", () => {
    const { GITHUB_APP_CLIENT_SECRET: _secret, AUTH_SECRET: _auth, ...partial } = signIn;
    expect(problemsOf(partial).problems).toEqual([
      "GITHUB_APP_CLIENT_SECRET, AUTH_SECRET: required once any of GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, AUTH_SECRET is set",
    ]);
    expect(problemsOf({ AUTH_SECRET: signIn.AUTH_SECRET }).problems[0]).toContain(
      "GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET: required",
    );
  });

  it("needs one origin to come back to, a key that is one, and a secret that is not short", () => {
    const { PUBLIC_URL: _url, ...withoutOrigin } = signIn;
    expect(problemsOf(withoutOrigin).problems).toEqual([
      "PUBLIC_URL: required for signing in, which needs one origin to come back to",
    ]);
    const badKey = problemsOf({ ...signIn, GITHUB_APP_PRIVATE_KEY: "not-a-key-hunter2" });
    expect(badKey.problems).toEqual([
      "GITHUB_APP_PRIVATE_KEY: must be a private key in PEM format",
    ]);
    expect(badKey.message).not.toContain("hunter2");
    expect(problemsOf({ ...signIn, AUTH_SECRET: "short" }).problems).toEqual([
      "AUTH_SECRET: must be at least 32 characters",
    ]);
    expectRefused("PERMISSION_TTL_SECONDS", ["86400"], signIn);
  });

  describe("as an account of the installation (ADR-0171)", () => {
    const accounts = {
      LOCAL_ACCOUNTS: "true",
      PUBLIC_URL: "https://skills.example.test",
      AUTH_SECRET: signIn.AUTH_SECRET,
    };

    it("is off unless asked for, and then keeps the secret and the sessions' lifetimes", () => {
      expect(load().accounts).toBeUndefined();
      expect(load({ LOCAL_ACCOUNTS: "false" }).accounts).toBeUndefined();
      const config = load({ ...accounts, SESSION_TTL_DAYS: "7" });
      expect(config.accounts).toEqual({
        secret: signIn.AUTH_SECRET,
        sessionTtlMs: 7 * 86_400_000,
        sessionHistoryMs: 90 * 86_400_000,
      });
      // Nobody signs in at a git host then, whatever git host the packs come from.
      expect(config.auth).toBeUndefined();
      expect(config.gitHosts).toEqual(["gh"]);
    });

    it("works without a git host, whose refusal of the secret it lifts", () => {
      const config = load({ ...accounts, GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" });
      expect(config.gitHosts).toEqual([]);
      expect(config.accounts?.secret).toBe(signIn.AUTH_SECRET);
    });

    it("says which of the secret and the origin is missing", () => {
      expect(problemsOf({ LOCAL_ACCOUNTS: "true" }).problems).toEqual([
        "AUTH_SECRET: required when LOCAL_ACCOUNTS is true: the passwords of the accounts are hashed under it",
        "PUBLIC_URL: required when LOCAL_ACCOUNTS is true: signing in needs one origin, which does not change with the request",
      ]);
      const { PUBLIC_URL: _url, ...withoutOrigin } = accounts;
      expect(problemsOf(withoutOrigin).problems).toEqual([
        "PUBLIC_URL: required when LOCAL_ACCOUNTS is true: signing in needs one origin, which does not change with the request",
      ]);
      const { AUTH_SECRET: _secret, ...withoutSecret } = accounts;
      expect(problemsOf(withoutSecret).problems).toEqual([
        "AUTH_SECRET: required when LOCAL_ACCOUNTS is true: the passwords of the accounts are hashed under it",
      ]);
      expectRefused("LOCAL_ACCOUNTS", ["yes"], accounts);
    });

    it("is not configured together with signing in at a git host", () => {
      const refused = problemsOf({ ...signIn, LOCAL_ACCOUNTS: "true" });
      expect(refused.problems).toEqual([
        "LOCAL_ACCOUNTS: cannot be true together with GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET: people sign in at a git host or as accounts of the installation, not both",
      ]);
      expect(refused.message).not.toContain(signIn.AUTH_SECRET);
      expect(refused.message).not.toContain(signIn.GITHUB_APP_CLIENT_SECRET);
      // One setting of the app is as much of a mistake as all of them.
      expect(problemsOf({ ...accounts, GITHUB_APP_ID: "123456" }).problems).toEqual([
        "LOCAL_ACCOUNTS: cannot be true together with GITHUB_APP_ID: people sign in at a git host or as accounts of the installation, not both",
      ]);
    });
  });
});

describe("the search by meaning", () => {
  it("is off until its servers are configured, and reads each with its model and safe bounds", () => {
    expect(load().meaning).toEqual({
      embeddings: undefined,
      reranker: undefined,
    });
    const { meaning } = load({
      EMBEDDINGS_URL: "http://inference.internal:8080/v1/embeddings",
      EMBEDDINGS_MODEL: "an-embedding-model",
      EMBEDDINGS_QUERY_INSTRUCTION: "Given a question, retrieve the sections that answer it",
      RERANKER_URL: "http://inference.internal:8081/v1/rerank",
      RERANKER_MODEL: "a-reranking-model",
    });
    expect(meaning.embeddings).toEqual({
      url: "http://inference.internal:8080/v1/embeddings",
      model: "an-embedding-model",
      scope: "none",
      dimensions: 1024,
      queryInstruction: "Given a question, retrieve the sections that answer it",
      key: undefined,
      timeoutMs: 60_000,
      queryTimeoutMs: 5000,
      concurrency: 2,
      batchTexts: 16,
      batchChars: 32_000,
      textChars: 8000,
      textTokens: 4096,
      queryTokens: 128,
      bounds: { maxBytesPerRepository: 8_388_608, maxBytesPerAccountPerDay: 33_554_432 },
    });
    expect(meaning.reranker).toEqual({
      url: "http://inference.internal:8081/v1/rerank",
      model: "a-reranking-model",
      key: undefined,
      timeoutMs: 5000,
      concurrency: 2,
      candidates: 10,
    });
  });

  it("reads the bounds and the credentials, from a file too", () => {
    const { meaning } = load(
      {
        EMBEDDINGS_URL: "https://inference.example/v1/embeddings",
        EMBEDDINGS_MODEL: "m",
        EMBEDDINGS_SCOPE: "public",
        EMBEDDINGS_DIMENSIONS: "256",
        EMBEDDINGS_KEY_FILE: "/run/secrets/embeddings",
        EMBEDDINGS_TIMEOUT_MS: "120000",
        EMBEDDINGS_QUERY_TIMEOUT_MS: "2000",
        EMBEDDINGS_CONCURRENCY: "4",
        EMBEDDINGS_BATCH_TEXTS: "64",
        EMBEDDINGS_BATCH_CHARS: "200000",
        EMBEDDINGS_TEXT_CHARS: "16000",
        EMBEDDINGS_TEXT_TOKENS: "6000",
        EMBEDDINGS_QUERY_TOKENS: "256",
        RERANKER_URL: "https://inference.example/v1/rerank",
        RERANKER_MODEL: "r",
        RERANKER_KEY: "a-reranking-key",
        RERANKER_TIMEOUT_MS: "3000",
        RERANKER_CONCURRENCY: "1",
        RERANKER_CANDIDATES: "20",
      },
      (path) => (path === "/run/secrets/embeddings" ? "an-embeddings-key\n" : "?"),
    );
    expect(meaning.embeddings).toMatchObject({
      scope: "public",
      dimensions: 256,
      key: "an-embeddings-key",
      timeoutMs: 120_000,
      queryTimeoutMs: 2000,
      concurrency: 4,
      batchTexts: 64,
      batchChars: 200_000,
      textChars: 16_000,
      textTokens: 6000,
      queryTokens: 256,
    });
    expect(meaning.reranker).toMatchObject({
      key: "a-reranking-key",
      timeoutMs: 3000,
      concurrency: 1,
      candidates: 20,
    });
  });

  it("bounds what is embedded for a repository and for an account's day, unless told 0 (ADR-0203)", () => {
    const servers = {
      EMBEDDINGS_URL: "http://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
    };
    const boundsOf = (variables: Variables) =>
      load({ ...servers, ...variables }).meaning.embeddings?.bounds;
    // Eight mebibytes a repository, thirty-two a day for the repositories of one account.
    expect(boundsOf({})).toEqual({
      maxBytesPerRepository: 8_388_608,
      maxBytesPerAccountPerDay: 33_554_432,
    });
    expect(
      boundsOf({
        EMBEDDINGS_MAX_REPOSITORY_BYTES: "1048576",
        EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES: "4194304",
      }),
    ).toEqual({ maxBytesPerRepository: 1_048_576, maxBytesPerAccountPerDay: 4_194_304 });
    // 0 is no bound, each for itself: the bound is left out, not held at nothing.
    const daily = boundsOf({ EMBEDDINGS_MAX_REPOSITORY_BYTES: "0" });
    expect(daily).toEqual({ maxBytesPerAccountPerDay: 33_554_432 });
    expect(daily).not.toHaveProperty("maxBytesPerRepository");
    const neither = boundsOf({
      EMBEDDINGS_MAX_REPOSITORY_BYTES: "0",
      EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES: "0",
    });
    expect(neither).toEqual({});
    expect(neither).not.toHaveProperty("maxBytesPerAccountPerDay");
    for (const name of ["EMBEDDINGS_MAX_REPOSITORY_BYTES", "EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES"]) {
      expectRefused(name, ["-1", "1.5", "many", "1099511627777"], servers);
    }
  });

  it("reads what the numbers of the models mean, which has no default (ADR-0138)", () => {
    const servers = {
      EMBEDDINGS_URL: "http://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
      RERANKER_URL: "http://inference.internal/v1/rerank",
      RERANKER_MODEL: "r",
    };
    // The scale of a similarity and of a score is the model's own: unset, nothing is judged by it.
    const unsaid = load(servers).meaning;
    expect(unsaid.embeddings?.near).toBeUndefined();
    expect(unsaid.embeddings?.far).toBeUndefined();
    expect(unsaid.reranker?.relevant).toBeUndefined();
    expect(unsaid.reranker?.irrelevant).toBeUndefined();
    const { meaning } = load({
      ...servers,
      EMBEDDINGS_NEAR: "0.6",
      EMBEDDINGS_FAR: "0.45",
      RERANKER_RELEVANT: "0",
      RERANKER_IRRELEVANT: "-9.5",
    });
    expect(meaning.embeddings).toMatchObject({ near: 0.6, far: 0.45 });
    expect(meaning.reranker).toMatchObject({ relevant: 0, irrelevant: -9.5 });
    expect(
      problemsOf({ ...servers, EMBEDDINGS_NEAR: "near", EMBEDDINGS_FAR: "1.5" }).problems,
    ).toEqual(["EMBEDDINGS_NEAR: must be a number", "EMBEDDINGS_FAR: must be between -1 and 1"]);
    expect(
      problemsOf({ ...servers, EMBEDDINGS_NEAR: "0.4", EMBEDDINGS_FAR: "0.5" }).problems,
    ).toEqual(["EMBEDDINGS_FAR: must not be over EMBEDDINGS_NEAR"]);
    expect(
      problemsOf({ ...servers, RERANKER_RELEVANT: "0.1", RERANKER_IRRELEVANT: "0.5" }).problems,
    ).toEqual(["RERANKER_IRRELEVANT: must not be over RERANKER_RELEVANT"]);
    expect(problemsOf({ EMBEDDINGS_NEAR: "0.6", RERANKER_IRRELEVANT: "0.01" }).problems).toEqual([
      "EMBEDDINGS_NEAR: read only with EMBEDDINGS_URL",
      "RERANKER_IRRELEVANT: read only with RERANKER_URL",
    ]);
  });

  it("wants a model with each server and nothing for a server that is not there, and one line of task", () => {
    expect(
      problemsOf({ EMBEDDINGS_URL: "http://inference.internal/v1/embeddings" }).problems,
    ).toEqual(["EMBEDDINGS_MODEL: required with EMBEDDINGS_URL"]);
    expect(
      problemsOf({ EMBEDDINGS_MODEL: "m", EMBEDDINGS_KEY: "k", RERANKER_MODEL: "r" }).problems,
    ).toEqual([
      "EMBEDDINGS_MODEL: read only with EMBEDDINGS_URL",
      "EMBEDDINGS_KEY: read only with EMBEDDINGS_URL",
      "RERANKER_MODEL: read only with RERANKER_URL",
    ]);
    expect(problemsOf({ RERANKER_URL: "http://inference.internal/v1/rerank" }).problems).toEqual([
      "RERANKER_MODEL: required with RERANKER_URL",
    ]);
    const twoLines = problemsOf({
      EMBEDDINGS_URL: "http://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
      EMBEDDINGS_QUERY_INSTRUCTION: "one line\nand another",
    });
    expect(twoLines.problems).toEqual([
      "EMBEDDINGS_QUERY_INSTRUCTION: must be one line of at most 500 characters",
    ]);
    expect(
      wrongOf({
        EMBEDDINGS_URL: "ftp://inference.internal/v1/embeddings",
        EMBEDDINGS_MODEL: "m",
        EMBEDDINGS_DIMENSIONS: "7",
      }),
    ).toEqual(["EMBEDDINGS_DIMENSIONS", "EMBEDDINGS_URL"]);
  });
});
