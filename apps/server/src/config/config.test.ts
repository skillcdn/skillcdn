import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONSENT_REGIONS } from "../http/consent-regions.js";
import { RATE_LIMIT_DEFAULTS } from "../limits/limits.js";
import { ConfigError, loadConfig, loadIndexLimits } from "./config.js";

const DATABASE_URL = "postgres://user:not-a-real-password@db.internal:5432/skillcdn";
const noFiles = (): string => {
  throw new Error("no file expected");
};

function problemsOf(
  environment: Record<string, string | undefined>,
  readFile: (path: string) => string = noFiles,
) {
  try {
    loadConfig(environment, readFile);
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the configuration to be rejected");
}

describe("loadConfig", () => {
  it("needs only a database and fills in safe defaults", () => {
    const config = loadConfig({ DATABASE_URL }, noFiles);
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
    const versionOf = (value: string | undefined) =>
      loadConfig({ DATABASE_URL, SERVER_VERSION: value }, noFiles).version;
    // A build that was told none, and one whose argument came out empty.
    expect(versionOf(undefined)).toBe("0.0.0");
    expect(versionOf("")).toBe("0.0.0");
    expect(versionOf("1.2.3")).toBe("1.2.3");
    expect(versionOf("1.2.3-4-gabc1234")).toBe("1.2.3-4-gabc1234");
    expect(versionOf("1.2.3+abc1234")).toBe("1.2.3+abc1234");

    // It goes into a header: nothing that is not a version, and no second line.
    const lineBreak = String.fromCodePoint(13, 10);
    for (const not of ["v1.2.3", "1.2", "latest", "1.2.3 (ours)", `1.2.3${lineBreak}x-added: 1`]) {
      expect(problemsOf({ DATABASE_URL, SERVER_VERSION: not }).problems).toEqual([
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
    const built = { DATABASE_URL, SERVER_VERSION_FILE: file };
    expect(loadConfig(built, read("1.2.3+abc1234\n")).version).toBe("1.2.3+abc1234");
    expect(loadConfig(built, read("1.2.3\n")).version).toBe("1.2.3");
    // A file that says nothing is a build that was told nothing.
    expect(loadConfig(built, read("\n")).version).toBe("0.0.0");
    expect(loadConfig({ DATABASE_URL, SERVER_VERSION_FILE: "" }, noFiles).version).toBe("0.0.0");

    // A version the deployment names is said instead, and the file is not read.
    expect(loadConfig({ ...built, SERVER_VERSION: "0.0.0" }, noFiles).version).toBe("0.0.0");
    expect(loadConfig({ ...built, SERVER_VERSION: "" }, read("1.2.3\n")).version).toBe("1.2.3");

    // What the file holds is refused like a variable, and a file that is not there is named.
    expect(problemsOf(built, read("latest\n")).problems).toEqual([
      "SERVER_VERSION: must be a version such as 1.2.3",
    ]);
    expect(problemsOf(built).problems).toEqual([`SERVER_VERSION_FILE: cannot read ${file}`]);
  });

  it("reads overrides and treats empty variables as unset", () => {
    const config = loadConfig(
      {
        DATABASE_URL,
        NODE_ENV: "development",
        PORT: "9090",
        LOG_LEVEL: "",
        GITHUB_TOKEN: "",
        GITHUB_API_URL: "https://github.example.test/api/v3",
        INDEX_WAIT_MS: "0",
      },
      noFiles,
    );
    expect(config.http.port).toBe(9090);
    expect(config.logLevel).toBe("info");
    expect(config.github).toEqual({
      apiUrl: "https://github.example.test/api/v3",
      token: undefined,
    });
    expect(config.indexing.waitMs).toBe(0);
  });

  it("trusts no proxy unless told to", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).http).toMatchObject({
      keepAliveMs: 65_000,
      requestTimeoutMs: 60_000,
      accessLog: true,
      trustedProxies: [],
      clientIpHeader: "x-forwarded-for",
      requestIdHeader: "x-request-id",
    });
  });

  it("reads the reverse-proxy settings", () => {
    const config = loadConfig(
      {
        DATABASE_URL,
        TRUSTED_PROXIES: "127.0.0.1, 10.0.0.0/8,::1/128,",
        CLIENT_IP_HEADER: "X-Real-IP",
        REQUEST_ID_HEADER: "X-Trace-Id",
        ACCESS_LOG: "false",
        HTTP_KEEP_ALIVE_SECONDS: "620",
      },
      noFiles,
    );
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
    const error = problemsOf({
      DATABASE_URL,
      TRUSTED_PROXIES: "10.0.0.0/8, proxy.internal",
      CLIENT_IP_HEADER: "x forwarded for",
      ACCESS_LOG: "yes",
    });
    expect(error.problems.map((problem) => problem.split(":")[0]).sort()).toEqual([
      "ACCESS_LOG",
      "CLIENT_IP_HEADER",
      "TRUSTED_PROXIES",
    ]);
  });

  it("limits each client by the defaults unless told otherwise", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).rateLimits).toEqual(RATE_LIMIT_DEFAULTS);
    expect(loadConfig({ DATABASE_URL, RATE_LIMITS: "" }, noFiles).rateLimits).toEqual(
      RATE_LIMIT_DEFAULTS,
    );
    const changed = loadConfig(
      { DATABASE_URL, RATE_LIMITS: "register=20/3600 search=300/60 index=off" },
      noFiles,
    ).rateLimits;
    expect(changed).toEqual({
      ...RATE_LIMIT_DEFAULTS,
      register: { count: 20, seconds: 3600 },
      search: { count: 300, seconds: 60 },
      index: undefined,
    });
    const off = loadConfig({ DATABASE_URL, RATE_LIMITS: "off" }, noFiles).rateLimits;
    expect(Object.values(off)).toEqual(Object.keys(RATE_LIMIT_DEFAULTS).map(() => undefined));
  });

  it("rejects a limit of a bucket that is not one, and a rate that is not written as one", () => {
    for (const value of ["everything=1/60", "register=10", "register=0/60", "register=10/60/1"]) {
      const { problems } = problemsOf({ DATABASE_URL, RATE_LIMITS: value });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^RATE_LIMITS: /);
    }
    // The problem names the buckets there are, for whoever misspelled one.
    expect(problemsOf({ DATABASE_URL, RATE_LIMITS: "serach=1/60" }).problems[0]).toContain(
      "register, connect",
    );
  });

  it("reads the admin token, which must be long enough not to be guessed", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).admin.token).toBeUndefined();
    const token = "a".repeat(32);
    expect(loadConfig({ DATABASE_URL, ADMIN_TOKEN: token }, noFiles).admin.token).toBe(token);
    expect(problemsOf({ DATABASE_URL, ADMIN_TOKEN: "short" }).problems).toEqual([
      "ADMIN_TOKEN: must be at least 32 characters",
    ]);
    expect(
      loadConfig({ DATABASE_URL, ADMIN_TOKEN_FILE: "/run/secrets/admin" }, () => `${token}\n`).admin
        .token,
    ).toBe(token);
  });

  it("reads the port of the admin API's own listener, which is another than the main one", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).admin.port).toBeUndefined();
    expect(loadConfig({ DATABASE_URL, ADMIN_PORT: "11187" }, noFiles).admin.port).toBe(11187);
    // An empty value is not set, as everywhere: one listener.
    expect(loadConfig({ DATABASE_URL, ADMIN_PORT: "" }, noFiles).admin.port).toBeUndefined();
    expect(problemsOf({ DATABASE_URL, ADMIN_PORT: "11188" }).problems).toEqual([
      "ADMIN_PORT: must be another port than PORT",
    ]);
    expect(problemsOf({ DATABASE_URL, PORT: "9090", ADMIN_PORT: "9090" }).problems).toEqual([
      "ADMIN_PORT: must be another port than PORT",
    ]);
    for (const port of ["0", "65536", "eleven"]) {
      expect(problemsOf({ DATABASE_URL, ADMIN_PORT: port }).problems[0]).toMatch(/^ADMIN_PORT: /);
    }
  });

  it("keeps an event of the audit record a year, or as long as it is told, or always", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).audit.retentionMs).toBe(365 * 86_400_000);
    expect(
      loadConfig({ DATABASE_URL, AUDIT_RETENTION_DAYS: "30" }, noFiles).audit.retentionMs,
    ).toBe(30 * 86_400_000);
    // Zero removes nothing: an event is kept until someone removes it by hand.
    expect(loadConfig({ DATABASE_URL, AUDIT_RETENTION_DAYS: "0" }, noFiles).audit.retentionMs).toBe(
      0,
    );
    for (const days of ["-1", "3651", "a year"]) {
      expect(problemsOf({ DATABASE_URL, AUDIT_RETENTION_DAYS: days }).problems[0]).toMatch(
        /^AUDIT_RETENTION_DAYS: /,
      );
    }
  });

  it("reads the indexing limits on their own, for the role that needs nothing else", () => {
    expect(loadIndexLimits({})).toEqual(loadConfig({ DATABASE_URL }, noFiles).indexing.limits);
    expect(loadIndexLimits({ INDEX_MAX_FILES: "5", DATABASE_URL: "" })).toMatchObject({
      maxIndexedFiles: 5,
    });
    expect(() => loadIndexLimits({ INDEX_MAX_FILES: "many" })).toThrow(ConfigError);
  });

  it("reads where the web UI is and what the public origin is, with no default origin", () => {
    // No installation is described as another: without PUBLIC_URL, pages follow the request.
    expect(loadConfig({ DATABASE_URL }, noFiles).web).toMatchObject({
      root: undefined,
      publicUrl: undefined,
    });
    expect(loadConfig({ DATABASE_URL, NODE_ENV: "development" }, noFiles).web.publicUrl).toBe(
      undefined,
    );
    const config = loadConfig(
      { DATABASE_URL, WEB_ROOT: "/app/web", PUBLIC_URL: "https://Skills.Example.com/" },
      noFiles,
    );
    expect(config.web).toMatchObject({ root: "/app/web", publicUrl: "https://skills.example.com" });
    for (const value of [
      "skills.example.com",
      "ftp://skills.example.com",
      "https://skills.example.com/app",
      "https://skills.example.com/?x=1",
      "https://user@skills.example.com",
    ]) {
      expect(problemsOf({ DATABASE_URL, PUBLIC_URL: value }).problems, value).toHaveLength(1);
    }
  });

  it("bounds the time of one indexing, ten minutes unless told otherwise (ADR-0159)", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).indexing.timeoutMs).toBe(600_000);
    expect(
      loadConfig({ DATABASE_URL, INDEX_TIMEOUT_SECONDS: "90" }, noFiles).indexing.timeoutMs,
    ).toBe(90_000);
    for (const value of ["0", "9", "86401", "soon"]) {
      expect(problemsOf({ DATABASE_URL, INDEX_TIMEOUT_SECONDS: value }).problems).toHaveLength(1);
    }
  });

  it("draws a few social previews at once unless told otherwise (ADR-0157)", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).web.socialConcurrency).toBe(2);
    expect(
      loadConfig({ DATABASE_URL, SOCIAL_CARD_CONCURRENCY: "6" }, noFiles).web.socialConcurrency,
    ).toBe(6);
    for (const value of ["0", "65", "two"]) {
      expect(problemsOf({ DATABASE_URL, SOCIAL_CARD_CONCURRENCY: value }).problems).toHaveLength(1);
    }
  });

  it("serves packs from a directory of its own only when one is named", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).packs).toBeUndefined();
    expect(loadConfig({ DATABASE_URL, PACKS_DIR: "/srv/packs" }, noFiles).packs).toEqual({
      root: "/srv/packs",
      access: "public",
    });
    // An empty value is no value, as for every variable.
    expect(loadConfig({ DATABASE_URL, PACKS_DIR: "" }, noFiles).packs).toBeUndefined();
    // Read with a token only where the deployment says so, and by no other word (ADR-0088).
    expect(
      loadConfig({ DATABASE_URL, PACKS_DIR: "/srv/packs", PACKS_ACCESS: "token" }, noFiles).packs,
    ).toEqual({ root: "/srv/packs", access: "token" });
    expect(() =>
      loadConfig({ DATABASE_URL, PACKS_DIR: "/srv/packs", PACKS_ACCESS: "private" }, noFiles),
    ).toThrow(ConfigError);
  });

  it("reads repositories from the git host unless told there is none, which takes a directory of packs and no landing (ADR-0168)", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).gitHosts).toEqual(["gh"]);
    expect(loadConfig({ DATABASE_URL, GIT_HOSTS: "gh" }, noFiles).gitHosts).toEqual(["gh"]);
    const without = loadConfig(
      { DATABASE_URL, GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" },
      noFiles,
    );
    expect(without.gitHosts).toEqual([]);
    expect(without.auth).toBeUndefined();
    // No landing, said or not: the browse page is the front page.
    expect(without.web.tags.landingSections).toEqual([]);
    expect(
      loadConfig(
        { DATABASE_URL, GIT_HOSTS: "none", PACKS_DIR: "/srv/packs", LANDING_SECTIONS: "none" },
        noFiles,
      ).web.tags.landingSections,
    ).toEqual([]);
    expect(problemsOf({ DATABASE_URL, GIT_HOSTS: "none" }).problems).toEqual([
      "PACKS_DIR: required when GIT_HOSTS is none: without a git host, the packs of a directory are all the deployment serves",
    ]);
    expect(
      problemsOf({
        DATABASE_URL,
        GIT_HOSTS: "none",
        PACKS_DIR: "/srv/packs",
        LANDING_SECTIONS: "packs,faq",
      }).problems,
    ).toEqual([
      "LANDING_SECTIONS: must be none or unset when GIT_HOSTS is none: the landing presents the reference packs, which are read from a git host",
    ]);
    expect(
      problemsOf({ DATABASE_URL, GIT_HOSTS: "gitlab" }).problems.map(
        (problem) => problem.split(":")[0],
      ),
    ).toEqual(["GIT_HOSTS"]);
  });

  it("lets a page of any origin read a deployment with a git host under any name, and none one without, unless told otherwise (ADR-0177)", () => {
    const hostless = { DATABASE_URL, GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" };
    expect(loadConfig({ DATABASE_URL }, noFiles).http).toMatchObject({
      corsOrigins: "*",
      hostNames: undefined,
    });
    // A public URL alone does not make a deployment with a git host keep to its name.
    expect(
      loadConfig({ DATABASE_URL, PUBLIC_URL: "https://skills.example.com" }, noFiles).http
        .hostNames,
    ).toBeUndefined();
    expect(loadConfig(hostless, noFiles).http).toMatchObject({ corsOrigins: [], hostNames: [] });
    // The names of an installation without a git host: that of its URL, and those it is given.
    expect(
      loadConfig(
        {
          ...hostless,
          PUBLIC_URL: "http://packs.example:11188",
          ALLOWED_HOSTS: "Shelf, shelf.lab.example",
          CORS_ORIGINS: "https://App.Example/, http://10.0.0.7:8080",
        },
        noFiles,
      ).http,
    ).toMatchObject({
      corsOrigins: ["https://app.example", "http://10.0.0.7:8080"],
      hostNames: ["packs.example", "shelf", "shelf.lab.example"],
    });
    expect(loadConfig({ ...hostless, CORS_ORIGINS: "*" }, noFiles).http.corsOrigins).toBe("*");
    // Either may be said where there is a git host as well.
    expect(
      loadConfig(
        {
          DATABASE_URL,
          PUBLIC_URL: "https://skills.example.com",
          CORS_ORIGINS: "none",
          ALLOWED_HOSTS: "skills.internal",
        },
        noFiles,
      ).http,
    ).toMatchObject({ corsOrigins: [], hostNames: ["skills.example.com", "skills.internal"] });
    // Empty is unset, as for every variable.
    expect(
      loadConfig({ ...hostless, CORS_ORIGINS: "", ALLOWED_HOSTS: "" }, noFiles).http,
    ).toMatchObject({ corsOrigins: [], hostNames: [] });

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
    for (const value of ["*,https://app.example", "app.example", "https://*.example"]) {
      expect(
        problemsOf({ DATABASE_URL, CORS_ORIGINS: value }).problems.map(
          (problem) => problem.split(":")[0],
        ),
      ).toEqual(["CORS_ORIGINS"]);
    }
    for (const value of ["*", "*.example", "packs.example:8080", "packs.example/"]) {
      expect(
        problemsOf({ DATABASE_URL, ALLOWED_HOSTS: value }).problems.map(
          (problem) => problem.split(":")[0],
        ),
      ).toEqual(["ALLOWED_HOSTS"]);
    }
  });

  it("takes published packs only where it is turned on, with a directory and the operator's token", () => {
    const ADMIN_TOKEN = "an-operator-token-of-enough-length";
    const base = { DATABASE_URL, PACKS_DIR: "/srv/packs", ADMIN_TOKEN };
    expect(loadConfig(base, noFiles).packs?.publish).toBeUndefined();
    expect(loadConfig({ ...base, PACKS_PUBLISH: "off" }, noFiles).packs?.publish).toBeUndefined();
    expect(loadConfig({ ...base, PACKS_PUBLISH: "on" }, noFiles).packs?.publish).toEqual({
      maxBytes: 1024 ** 3,
      maxFileBytes: 256 * 1024 ** 2,
      maxFiles: 20_000,
      keep: 3,
      timeoutMs: 900_000,
      recordMs: 365 * 86_400_000,
    });
    expect(
      loadConfig(
        {
          ...base,
          PACKS_PUBLISH: "on",
          PACKS_PUBLISH_MAX_BYTES: String(32 * 1024 ** 3),
          PACKS_PUBLISH_MAX_FILE_BYTES: "4096",
          PACKS_PUBLISH_MAX_FILES: "10",
          PACKS_PUBLISH_KEEP: "0",
          PACKS_PUBLISH_TIMEOUT_SECONDS: "3600",
          PACKS_PUBLISH_RECORD_DAYS: "0",
        },
        noFiles,
      ).packs?.publish,
    ).toEqual({
      maxBytes: 32 * 1024 ** 3,
      maxFileBytes: 4096,
      maxFiles: 10,
      keep: 0,
      timeoutMs: 3_600_000,
      // Zero days keeps every row.
      recordMs: undefined,
    });
    expect(problemsOf({ DATABASE_URL, ADMIN_TOKEN, PACKS_PUBLISH: "on" }).problems).toEqual([
      "PACKS_PUBLISH: needs PACKS_DIR, the directory packs are published to",
    ]);
    expect(
      problemsOf({ DATABASE_URL, PACKS_DIR: "/srv/packs", PACKS_PUBLISH: "on" }).problems,
    ).toEqual(["PACKS_PUBLISH: needs ADMIN_TOKEN, which makes the tokens that publish"]);
    for (const [name, value] of [
      ["PACKS_PUBLISH", "yes"],
      ["PACKS_PUBLISH_MAX_BYTES", "1024"],
      ["PACKS_PUBLISH_MAX_FILES", "0"],
      ["PACKS_PUBLISH_KEEP", "101"],
      ["PACKS_PUBLISH_TIMEOUT_SECONDS", "30"],
    ] as const) {
      expect(problemsOf({ ...base, [name]: value }).problems).toHaveLength(1);
    }
  });

  it("looks ahead of requests at what the operator lists, and keeps an unread index a month, unless told otherwise", () => {
    const { ahead, retentionMs } = loadConfig({ DATABASE_URL }, noFiles).indexing;
    expect(ahead).toEqual({ scope: "listed", intervalMs: 15 * 60_000, limit: 50 });
    expect(retentionMs).toBe(30 * 86_400_000);
    const set = loadConfig(
      {
        DATABASE_URL,
        INDEX_AHEAD: "packs",
        INDEX_AHEAD_MINUTES: "5",
        INDEX_AHEAD_LIMIT: "200",
        INDEX_RETENTION_DAYS: "0",
      },
      noFiles,
    ).indexing;
    expect(set.ahead).toEqual({ scope: "packs", intervalMs: 5 * 60_000, limit: 200 });
    // Zero keeps every index.
    expect(set.retentionMs).toBe(0);
    expect(() => loadConfig({ DATABASE_URL, INDEX_AHEAD: "everything" }, noFiles)).toThrow(
      ConfigError,
    );
  });

  it("takes the deployment's own pages and contact, each only when set", () => {
    const none = loadConfig({ DATABASE_URL }, noFiles).web.tags;
    expect([none.termsUrl, none.privacyUrl, none.contactEmail]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const config = loadConfig(
      {
        DATABASE_URL,
        TERMS_URL: "https://skills.example.com/terms",
        PRIVACY_URL: "https://skills.example.com/privacy",
        CONTACT_EMAIL: "content@skills.example.com",
      },
      noFiles,
    );
    expect(config.web.tags).toMatchObject({
      termsUrl: "https://skills.example.com/terms",
      privacyUrl: "https://skills.example.com/privacy",
      contactEmail: "content@skills.example.com",
    });
    for (const bad of [
      { TERMS_URL: "skills.example.com/terms" },
      { PRIVACY_URL: "ftp://skills.example.com/privacy" },
      { CONTACT_EMAIL: "not an address" },
      { CONTACT_EMAIL: "<content@skills.example.com>" },
    ]) {
      expect(problemsOf({ DATABASE_URL, ...bad }).problems).toHaveLength(1);
    }
  });

  it("takes the tags for search consoles and analytics, and refuses what is not one", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).web.tags).toMatchObject({
      googleSiteVerification: undefined,
      googleAnalyticsId: undefined,
    });
    expect(
      loadConfig(
        {
          DATABASE_URL,
          GOOGLE_SITE_VERIFICATION: "abc_DEF-123",
          GOOGLE_ANALYTICS_ID: "G-ABC123XYZ",
        },
        noFiles,
      ).web.tags,
    ).toMatchObject({ googleSiteVerification: "abc_DEF-123", googleAnalyticsId: "G-ABC123XYZ" });
    for (const bad of [
      { GOOGLE_SITE_VERIFICATION: '<meta content="x">' },
      { GOOGLE_ANALYTICS_ID: "UA-12345-1" },
      { GOOGLE_ANALYTICS_ID: "G-abc" },
    ]) {
      expect(() => loadConfig({ DATABASE_URL, ...bad }, noFiles)).toThrow(ConfigError);
    }
  });

  it("takes the token an app directory proves the hostname with, and refuses what is not one", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).openaiAppsChallenge).toBeUndefined();
    expect(
      loadConfig({ DATABASE_URL, OPENAI_APPS_CHALLENGE: "oa-challenge_1.2~3+/=" }, noFiles)
        .openaiAppsChallenge,
    ).toBe("oa-challenge_1.2~3+/=");
    // It is answered as it stands, so it is one line of visible ASCII and no longer than a
    // token is: nothing that would end the line, or read as more than a token.
    for (const bad of [
      "two tokens",
      "token\n",
      "token\tmore",
      `caf${String.fromCodePoint(0xe9)}`,
      "a".repeat(513),
    ]) {
      expect(() => loadConfig({ DATABASE_URL, OPENAI_APPS_CHALLENGE: bad }, noFiles)).toThrow(
        ConfigError,
      );
    }
  });

  it("keeps the answers of the search across packs, bounds it, and lists the terms and the sections of the front page", () => {
    const plain = loadConfig({ DATABASE_URL }, noFiles);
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
    const set = loadConfig(
      {
        DATABASE_URL,
        HUB_SEARCH_PARTS: "0",
        SEARCH_CACHE_SECONDS: "0",
        SEARCH_CACHE_ENTRIES: "10",
        SEARCH_CONCURRENCY: "2",
        SEARCH_SITEMAP_TERMS: " card  news , decks,,decks",
        LANDING_SECTIONS: "faq, packs",
        CONSOLE_URL: "https://console.example",
        CLI_INSTALL: "npm install -g @skillcdn/cli --registry https://npm.intra.example",
      },
      noFiles,
    );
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
    for (const line of [
      "npm install -g one\nrm -rf two",
      " npm install -g @skillcdn/cli",
      "npm install -g @skillcdn/cli ",
      "y".repeat(201),
      "npm install\u202e -g @skillcdn/cli",
    ]) {
      expect(
        problemsOf({ DATABASE_URL, CLI_INSTALL: line }).problems.map(
          (problem) => problem.split(":")[0],
        ),
        JSON.stringify(line),
      ).toEqual(["CLI_INSTALL"]);
    }
    expect(
      loadConfig({ DATABASE_URL, CLI_INSTALL: "y".repeat(200) }, noFiles).web.tags.cliInstall,
    ).toBe("y".repeat(200));
    expect(
      problemsOf({ DATABASE_URL, CONSOLE_URL: "console.example" }).problems.map(
        (problem) => problem.split(":")[0],
      ),
    ).toEqual(["CONSOLE_URL"]);
    expect(
      loadConfig({ DATABASE_URL, LANDING_SECTIONS: "none" }, noFiles).web.tags.landingSections,
    ).toEqual([]);
    // The rule names every section there is, so that it cannot fall behind the list.
    expect(problemsOf({ DATABASE_URL, LANDING_SECTIONS: "packs,hero" }).problems).toEqual([
      "LANDING_SECTIONS: must be none or a list of sections: agents, organizations, showcase, console, packs, steps, builders, faq, cta",
    ]);
    expect(() => loadConfig({ DATABASE_URL, SEARCH_CONCURRENCY: "0" }, noFiles)).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ DATABASE_URL, HUB_SEARCH_PARTS: "-1" }, noFiles)).toThrow(
      ConfigError,
    );
  });

  it("reads where a proxy names the visitor's region, and where analytics ask first", () => {
    const plain = loadConfig({ DATABASE_URL }, noFiles);
    expect(plain.http.clientCountryHeader).toBeUndefined();
    expect(plain.http.clientRegionHeader).toBeUndefined();
    expect(plain.http.clientCityHeader).toBeUndefined();
    expect(plain.web.tags.analyticsConsentRegions).toEqual(DEFAULT_CONSENT_REGIONS);
    const placed = loadConfig(
      {
        DATABASE_URL,
        CLIENT_COUNTRY_HEADER: "X-Country",
        CLIENT_REGION_HEADER: "X-Region",
        CLIENT_CITY_HEADER: "X-City",
        ANALYTICS_CONSENT_REGIONS: "de, fr, us-ca",
      },
      noFiles,
    );
    expect(placed.http.clientCountryHeader).toBe("x-country");
    expect(placed.http.clientRegionHeader).toBe("x-region");
    expect(placed.http.clientCityHeader).toBe("x-city");
    expect(placed.web.tags.analyticsConsentRegions).toEqual(["DE", "FR", "US-CA"]);
    expect(
      loadConfig({ DATABASE_URL, ANALYTICS_CONSENT_REGIONS: "*" }, noFiles).web.tags
        .analyticsConsentRegions,
    ).toBe("*");
    expect(
      loadConfig({ DATABASE_URL, ANALYTICS_CONSENT_REGIONS: "none" }, noFiles).web.tags
        .analyticsConsentRegions,
    ).toEqual([]);
    expect(
      problemsOf({
        DATABASE_URL,
        CLIENT_COUNTRY_HEADER: "x country",
        CLIENT_REGION_HEADER: "x:region",
        CLIENT_CITY_HEADER: "x_city",
        ANALYTICS_CONSENT_REGIONS: "Germany",
      })
        .problems.map((problem) => problem.split(":")[0])
        .sort(),
    ).toEqual([
      "ANALYTICS_CONSENT_REGIONS",
      "CLIENT_CITY_HEADER",
      "CLIENT_COUNTRY_HEADER",
      "CLIENT_REGION_HEADER",
    ]);
  });

  it("counts usage unless told not to, and keys client hashes from a secret when given one", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).stats).toEqual({
      enabled: true,
      flushMs: 15_000,
      hashSecret: undefined,
    });
    expect(
      loadConfig({ DATABASE_URL, USAGE_STATS: "false", USAGE_STATS_FLUSH_SECONDS: "60" }, noFiles)
        .stats,
    ).toMatchObject({ enabled: false, flushMs: 60_000 });
    const secret = "s".repeat(32);
    expect(loadConfig({ DATABASE_URL, USAGE_HASH_SECRET: secret }, noFiles).stats.hashSecret).toBe(
      secret,
    );
    expect(
      loadConfig(
        { DATABASE_URL, USAGE_HASH_SECRET_FILE: "/run/secrets/usage" },
        () => `${secret}\n`,
      ).stats.hashSecret,
    ).toBe(secret);
    expect(problemsOf({ DATABASE_URL, USAGE_HASH_SECRET: "short" }).problems).toEqual([
      "USAGE_HASH_SECRET: must be at least 32 characters",
    ]);
  });

  it("reads secrets from files", () => {
    const files: Record<string, string> = {
      "/run/secrets/db": `${DATABASE_URL}\n`,
      "/run/secrets/gh": "token-from-file\n",
    };
    const config = loadConfig(
      { DATABASE_URL_FILE: "/run/secrets/db", GITHUB_TOKEN_FILE: "/run/secrets/gh" },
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
    expect(problemsOf({ DATABASE_URL, DATABASE_URL_FILE: "/run/secrets/db" }).problems).toContain(
      "DATABASE_URL and DATABASE_URL_FILE are both set; use one",
    );
    expect(
      problemsOf({ DATABASE_URL, GITHUB_TOKEN_FILE: "/missing" }, () => {
        throw new Error("ENOENT");
      }).problems,
    ).toContain("GITHUB_TOKEN_FILE: cannot read /missing");
  });

  it("lists every problem at once, by variable name", () => {
    const error = problemsOf({ PORT: "eighty", NODE_ENV: "staging", REF_TTL_SECONDS: "-1" });
    expect(error.problems.map((problem) => problem.split(":")[0]).sort()).toEqual([
      "DATABASE_URL",
      "NODE_ENV",
      "PORT",
      "REF_TTL_SECONDS",
    ]);
    expect(error.problems).toContain("DATABASE_URL: required");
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
    DATABASE_URL,
    PUBLIC_URL: "https://skills.example.test",
    GITHUB_APP_ID: "123456",
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_CLIENT_ID: "Iv23liExampleClientId",
    GITHUB_APP_CLIENT_SECRET: "client-secret-of-the-app",
    AUTH_SECRET: "an-auth-secret-of-at-least-32-characters",
  };

  it("is off until it is configured, and then has safe lifetimes", () => {
    expect(loadConfig({ DATABASE_URL }, noFiles).auth).toBeUndefined();
    const { auth } = loadConfig(signIn, noFiles);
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
    const { auth } = loadConfig(
      {
        ...signIn,
        GITHUB_WEB_URL: "https://github.example.test/",
        SESSION_TTL_DAYS: "7",
        SESSION_HISTORY_DAYS: "0",
        ACCESS_TOKEN_TTL_SECONDS: "600",
        REFRESH_TOKEN_TTL_DAYS: "14",
        PERMISSION_TTL_SECONDS: "0",
      },
      noFiles,
    );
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
    const oneLine = privateKey.trim().replaceAll("\n", "\n");
    expect(
      loadConfig({ ...signIn, GITHUB_APP_PRIVATE_KEY: oneLine }, noFiles).auth?.github.privateKey,
    ).toBe(privateKey.trim());
    const fromFile = loadConfig(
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
    expect(
      loadConfig({ ...signIn, GITHUB_APP_WEBHOOK_SECRET: secret }, noFiles).auth?.github
        .webhookSecret,
    ).toBe(secret);
    const fromFile = loadConfig(
      { ...signIn, GITHUB_APP_WEBHOOK_SECRET_FILE: "/run/secrets/webhook" },
      (path) => (path === "/run/secrets/webhook" ? `${secret}\n` : noFiles()),
    );
    expect(fromFile.auth?.github.webhookSecret).toBe(secret);

    const alone = problemsOf({ DATABASE_URL, GITHUB_APP_WEBHOOK_SECRET: secret });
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
      problemsOf({
        DATABASE_URL,
        GIT_HOSTS: "none",
        PACKS_DIR: "/srv/packs",
        GITHUB_APP_ID: "123456",
      }).problems,
    ).toEqual([
      "GITHUB_APP_ID: cannot be set when GIT_HOSTS is none: people sign in at a git host, and its events come from one",
    ]);
  });

  it("wants all of it or none of it, and names what is missing", () => {
    const { GITHUB_APP_CLIENT_SECRET: _secret, AUTH_SECRET: _auth, ...partial } = signIn;
    expect(problemsOf(partial).problems).toEqual([
      "GITHUB_APP_CLIENT_SECRET, AUTH_SECRET: required once any of GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, AUTH_SECRET is set",
    ]);
    expect(problemsOf({ DATABASE_URL, AUTH_SECRET: signIn.AUTH_SECRET }).problems[0]).toContain(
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
    expect(problemsOf({ ...signIn, PERMISSION_TTL_SECONDS: "86400" }).problems[0]).toContain(
      "PERMISSION_TTL_SECONDS",
    );
  });

  describe("as an account of the installation (ADR-0171)", () => {
    const accounts = {
      DATABASE_URL,
      LOCAL_ACCOUNTS: "true",
      PUBLIC_URL: "https://skills.example.test",
      AUTH_SECRET: signIn.AUTH_SECRET,
    };

    it("is off unless asked for, and then keeps the secret and the sessions' lifetimes", () => {
      expect(loadConfig({ DATABASE_URL }, noFiles).accounts).toBeUndefined();
      expect(
        loadConfig({ DATABASE_URL, LOCAL_ACCOUNTS: "false" }, noFiles).accounts,
      ).toBeUndefined();
      const config = loadConfig({ ...accounts, SESSION_TTL_DAYS: "7" }, noFiles);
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
      const config = loadConfig(
        { ...accounts, GIT_HOSTS: "none", PACKS_DIR: "/srv/packs" },
        noFiles,
      );
      expect(config.gitHosts).toEqual([]);
      expect(config.accounts?.secret).toBe(signIn.AUTH_SECRET);
    });

    it("says which of the secret and the origin is missing", () => {
      expect(problemsOf({ DATABASE_URL, LOCAL_ACCOUNTS: "true" }).problems).toEqual([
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
      expect(problemsOf({ ...accounts, LOCAL_ACCOUNTS: "yes" }).problems[0]).toContain(
        "LOCAL_ACCOUNTS",
      );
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
    expect(loadConfig({ DATABASE_URL }, noFiles).meaning).toEqual({
      embeddings: undefined,
      reranker: undefined,
    });
    const { meaning } = loadConfig(
      {
        DATABASE_URL,
        EMBEDDINGS_URL: "http://inference.internal:8080/v1/embeddings",
        EMBEDDINGS_MODEL: "an-embedding-model",
        EMBEDDINGS_QUERY_INSTRUCTION: "Given a question, retrieve the sections that answer it",
        RERANKER_URL: "http://inference.internal:8081/v1/rerank",
        RERANKER_MODEL: "a-reranking-model",
      },
      noFiles,
    );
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
    const { meaning } = loadConfig(
      {
        DATABASE_URL,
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

  it("reads what the numbers of the models mean, which has no default (ADR-0138)", () => {
    const servers = {
      DATABASE_URL,
      EMBEDDINGS_URL: "http://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
      RERANKER_URL: "http://inference.internal/v1/rerank",
      RERANKER_MODEL: "r",
    };
    // The scale of a similarity and of a score is the model's own: unset, nothing is judged by it.
    const unsaid = loadConfig(servers).meaning;
    expect(unsaid.embeddings?.near).toBeUndefined();
    expect(unsaid.embeddings?.far).toBeUndefined();
    expect(unsaid.reranker?.relevant).toBeUndefined();
    expect(unsaid.reranker?.irrelevant).toBeUndefined();
    const { meaning } = loadConfig({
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
    expect(
      problemsOf({ DATABASE_URL, EMBEDDINGS_NEAR: "0.6", RERANKER_IRRELEVANT: "0.01" }).problems,
    ).toEqual([
      "EMBEDDINGS_NEAR: read only with EMBEDDINGS_URL",
      "RERANKER_IRRELEVANT: read only with RERANKER_URL",
    ]);
  });

  it("wants a model with each server and nothing for a server that is not there, and one line of task", () => {
    expect(
      problemsOf({ DATABASE_URL, EMBEDDINGS_URL: "http://inference.internal/v1/embeddings" })
        .problems,
    ).toEqual(["EMBEDDINGS_MODEL: required with EMBEDDINGS_URL"]);
    expect(
      problemsOf({ DATABASE_URL, EMBEDDINGS_MODEL: "m", EMBEDDINGS_KEY: "k", RERANKER_MODEL: "r" })
        .problems,
    ).toEqual([
      "EMBEDDINGS_MODEL: read only with EMBEDDINGS_URL",
      "EMBEDDINGS_KEY: read only with EMBEDDINGS_URL",
      "RERANKER_MODEL: read only with RERANKER_URL",
    ]);
    expect(
      problemsOf({ DATABASE_URL, RERANKER_URL: "http://inference.internal/v1/rerank" }).problems,
    ).toEqual(["RERANKER_MODEL: required with RERANKER_URL"]);
    const twoLines = problemsOf({
      DATABASE_URL,
      EMBEDDINGS_URL: "http://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
      EMBEDDINGS_QUERY_INSTRUCTION: "one line\nand another",
    });
    expect(twoLines.problems).toEqual([
      "EMBEDDINGS_QUERY_INSTRUCTION: must be one line of at most 500 characters",
    ]);
    const wrong = problemsOf({
      DATABASE_URL,
      EMBEDDINGS_URL: "ftp://inference.internal/v1/embeddings",
      EMBEDDINGS_MODEL: "m",
      EMBEDDINGS_DIMENSIONS: "7",
    });
    expect(wrong.problems.map((problem) => problem.split(":")[0])).toEqual([
      "EMBEDDINGS_URL",
      "EMBEDDINGS_DIMENSIONS",
    ]);
  });
});
