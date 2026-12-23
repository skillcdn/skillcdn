import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT_FAILURE } from "./cli.js";
import {
  createFileStore,
  defaultConfigDir,
  type Login,
  loginAt,
  MAX_FILE_BYTES,
} from "./credentials.js";
import { newDirectory } from "./testing/pack.js";
import { run } from "./testing/run.js";

// The one file a token rests in (ADR-0056, ADR-0059): who can read it, and that a file the
// command does not understand is never taken for an empty one and written over.

const URL_AT = "https://skillcdn.example";
const TOKEN = "t".repeat(40);

/** A directory for the file, not there yet, and the store that keeps it. */
async function store() {
  const directory = join(await newDirectory(), "config", "skillcdn");
  return {
    directory,
    file: join(directory, "credentials.json"),
    store: createFileStore(directory, 1),
  };
}

/** The permissions of a file or a directory. */
const modeOf = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;

describe("the file the tokens are kept in", () => {
  it("lies in the person's own configuration directory, and never in a checkout", () => {
    const home = join("home", "mina");
    const own = join(home, ".config", "skillcdn");
    expect(defaultConfigDir({}, home)).toBe(own);
    expect(defaultConfigDir({ XDG_CONFIG_HOME: "" }, home)).toBe(own);
    expect(defaultConfigDir({ XDG_CONFIG_HOME: "xdg" }, home)).toBe(join("xdg", "skillcdn"));
  });

  it("is nothing before the first login, and gives every login back as it was kept", async () => {
    const { directory, file, store: kept } = await store();
    expect(await kept.load()).toBeUndefined();
    const logins: Login[] = [
      { url: URL_AT, token: TOKEN, since: undefined },
      { url: URL_AT, repository: "/gh/acme/skills", token: TOKEN, since: "2026-10-18T00:00:00Z" },
      { url: URL_AT, repository: "/local/harbour", may: "publish", token: TOKEN, since: undefined },
      { url: "http://127.0.0.1:11188", repository: "/local", token: TOKEN, since: undefined },
    ];
    expect(await kept.save({ logins })).toBe(file);
    expect(await kept.load()).toEqual({ logins });
    // Written whole and moved into place: nothing with a token in it is left beside the file.
    expect(await readdir(directory)).toEqual(["credentials.json"]);
  });

  it("is its person's alone to read, also in place of one others could read", async () => {
    // Windows keeps no such permissions: a file there answers the same whatever was asked.
    const own = process.platform === "win32" ? 0o666 : 0o600;
    const { directory, file, store: kept } = await store();
    await kept.save({ logins: [] });
    expect(await modeOf(file)).toBe(own);
    if (process.platform !== "win32") {
      expect(await modeOf(directory)).toBe(0o700);
    }
    const wide = await store();
    await mkdir(wide.directory, { recursive: true });
    await writeFile(wide.file, '{"logins":[]}', { mode: 0o644 });
    await wide.store.save({ logins: [{ url: URL_AT, token: TOKEN, since: undefined }] });
    expect(await modeOf(wide.file)).toBe(own);
  });

  const login = { url: URL_AT, token: TOKEN };
  it.each<readonly [what: string, text: string]>([
    ["no JSON", '{"logins":['],
    ["a list", "[]"],
    ["no logins", '{"version":1}'],
    ["a login that is none", JSON.stringify({ logins: [login, null] })],
    ["a login without a token", JSON.stringify({ logins: [{ url: URL_AT }] })],
    ["an empty token", JSON.stringify({ logins: [{ ...login, token: "" }] })],
    ["a token too long", JSON.stringify({ logins: [{ ...login, token: "t".repeat(1025) }] })],
    ["an origin with a path", JSON.stringify({ logins: [{ ...login, url: `${URL_AT}/gh` }] })],
    [
      "a repository spelled otherwise",
      JSON.stringify({ logins: [{ ...login, repository: "gh/acme/skills" }] }),
    ],
    ["a right nobody gives", JSON.stringify({ logins: [{ ...login, may: "administer" }] })],
  ])("is not read where it holds %s", async (_what, text) => {
    const { directory, file, store: kept } = await store();
    await mkdir(directory, { recursive: true });
    await writeFile(file, text);
    await expect(kept.load()).rejects.toMatchObject({
      code: "credentials.malformed",
      path: file,
    });
  });

  it("is not read past the most it may hold", async () => {
    const { directory, file, store: kept } = await store();
    await mkdir(directory, { recursive: true });
    const text = JSON.stringify({ logins: [login] });
    await writeFile(file, text.padEnd(MAX_FILE_BYTES));
    expect(await kept.load()).toEqual({ logins: [{ ...login, since: undefined }] });
    await writeFile(file, text.padEnd(MAX_FILE_BYTES + 1));
    await expect(kept.load()).rejects.toMatchObject({ code: "credentials.too_large" });
  });

  it("takes logins as long as it can read them again, and says when it is full", async () => {
    const { file, store: kept } = await store();
    const longest = (count: number): Login[] =>
      Array.from({ length: count }, (_, at) => ({
        url: `https://packs-${at}.example`,
        token: "t".repeat(1024),
        since: undefined,
      }));
    await kept.save({ logins: longest(500) });
    const { code } = await run(["login", "--url", URL_AT, "--token-stdin"], {
      store: kept,
      readStdin: async () => TOKEN,
    });
    expect(code).toBe(0);
    expect((await kept.load())?.logins).toHaveLength(501);

    const before = await readFile(file, "utf8");
    await expect(kept.save({ logins: longest(1000) })).rejects.toMatchObject({
      code: "credentials.full",
      path: file,
    });
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("stops a login and a logout where it cannot be read, and stays as it was", async () => {
    const { directory, file, store: kept } = await store();
    await mkdir(directory, { recursive: true });
    const damaged = `{"logins":[{"url":"${URL_AT}","token":"${TOKEN}"}`;
    await writeFile(file, damaged);
    for (const args of [
      ["login", "--url", URL_AT, "--token-stdin"],
      ["logout", "--url", URL_AT],
    ]) {
      const { code, out, err } = await run(args, {
        store: kept,
        readStdin: async () => "n".repeat(40),
      });
      expect(code, args[0]).toBe(EXIT_FAILURE);
      expect(out, args[0]).toBe("");
      expect(err, args[0]).toBe(`The credentials file ${file} could not be read as one.\n`);
      expect(await readFile(file, "utf8"), args[0]).toBe(damaged);
    }
  });
});

describe("the token a command presents", () => {
  const kept = (repository: string | undefined, may?: "publish"): Login => ({
    url: URL_AT,
    repository,
    ...(may === undefined ? {} : { may }),
    token: `${repository ?? "deployment"}${may === undefined ? "" : " to publish"}`,
    since: undefined,
  });
  const every = [
    kept(undefined),
    kept("/local"),
    kept("/local/harbour"),
    kept("/local/harbour/handbook"),
    kept("/gh/acme/skills"),
  ];

  it.each<readonly [asked: string | undefined, presented: string]>([
    ["/local/harbour/handbook", "/local/harbour/handbook"],
    ["/local/harbour/charts", "/local/harbour"],
    ["/local/dock/cranes", "/local"],
    ["/gh/acme/skills", "/gh/acme/skills"],
    ["/gh/acme/other", "deployment"],
    [undefined, "deployment"],
  ])("is for %s the one kept nearest to it: %s", (asked, presented) => {
    expect(loginAt({ logins: every }, URL_AT, asked)?.token).toBe(presented);
    // Nothing kept there is anything at another deployment, one on another port included.
    expect(loginAt({ logins: every }, `${URL_AT}:8443`, asked)).toBeUndefined();
  });

  it("is to publish the nearest kept to publish, before a nearer one that reads", () => {
    const logins = [
      ...every.filter((login) => login.repository !== "/local"),
      kept("/local", "publish"),
    ];
    const at = "/local/harbour/handbook";
    expect(loginAt({ logins }, URL_AT, at, "publish")?.token).toBe("/local to publish");
    expect(loginAt({ logins }, URL_AT, at, "read")?.token).toBe(at);
    // One kept without saying what it may is tried: a token made by hand is kept so.
    expect(loginAt({ logins: every }, URL_AT, at, "publish")?.token).toBe(at);
  });
});
