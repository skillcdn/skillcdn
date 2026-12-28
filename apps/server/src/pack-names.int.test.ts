import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restPackSchema, restPacksSchema, restSearchSchema } from "@skillcdn/core";
import { listLocalRepositories } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORNER } from "./publish/store.js";
import { ADMIN, operator, packToken } from "./testing/accounts.js";
import { createHarness, type Harness } from "./testing/harness.js";
import { packFiles, packWithOriginal, tarOf, writePack } from "./testing/local-packs.js";
import { indexed } from "./testing/mounts.js";
import { bearer, codeOf, initialize } from "./testing/requests.js";

// A pack of the directory has the names its folders have, letter for letter (ADR-0198): it is
// read, published to and written down under those names alone. Any other spelling is a name that
// is nothing, on every surface and to whoever asks, whether the file system would open the same
// folders by it (one that tells no case apart) or holds nothing by it (one that does): the tests
// say the same of both, and of a publish what each of the two then holds.

let testDatabase: TestDatabase;
const roots: string[] = [];
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
  await testDatabase?.drop();
});

/** An installation over a directory of its own that takes published packs, everyone's by default. */
function installation(): Harness & { readonly root: string } {
  const root = mkdtempSync(join(tmpdir(), "skillcdn-pack-names-"));
  roots.push(root);
  const h = createHarness(testDatabase, {
    packsRoot: root,
    packsAccess: "public",
    packsPublish: {},
    adminToken: ADMIN,
    gitHosts: "none",
    landing: false,
  });
  return { ...h, root };
}

/** A response as a caller can tell it from another: its status, the headers that say, its body. */
async function seen(response: Response) {
  return {
    status: response.status,
    challenge: response.headers.get("www-authenticate"),
    body: await response.text(),
  };
}

/** What every surface that reads a pack answers for an address, with the headers given. */
async function answers(h: Harness, address: string, headers: Record<string, string> = {}) {
  const asked = [
    `/api/v1/mounts${address}`,
    `/api/v1/browse${address}?path=docs`,
    `/api/v1/find${address}?q=ford`,
    `/api/v1/files${address}?path=docs/crossing.md`,
    `/api/v1/raw${address}?path=docs/crossing.md`,
  ];
  const answered = [];
  for (const path of asked) {
    answered.push(await seen(await h.request(path, { headers })));
  }
  answered.push(await seen(await initialize(h, address, headers)));
  return answered;
}

/** The names of an owner and a pack in other letters, and with a dot after them. */
const otherNamesOf = (owner: string, name: string): string[] => [
  `/local/${owner.toUpperCase()}/${name}`,
  `/local/${owner}/${name[0]?.toUpperCase()}${name.slice(1)}`,
  `/local/${owner}/${name}.`,
  `/local/${owner}./${name}`,
];

describe("a pack of the directory, asked for under a name its folders do not have", () => {
  let h: Harness & { readonly root: string };
  /** The token of the private pack, and one of every pack of the owner. */
  let reader: Record<string, string>;
  let owners: Record<string, string>;
  beforeAll(async () => {
    h = installation();
    writePack(h.root, "quay", "almanac", packFiles("Almanac", "The heron waits at the ford."));
    writePack(h.root, "quay", "ledger", packFiles("Ledger", "The abacus waits at the ford."));
    const set = await operator(h, "PUT", "/packs/local/quay/ledger/visibility", {
      visibility: "private",
    });
    expect(set.status).toBe(200);
    reader = bearer((await packToken(h, { address: "/local/quay/ledger" })).token);
    owners = bearer((await packToken(h, { address: "/local/quay" })).token);
    // Both are served under their own names: the one to everyone, the other to its token.
    await indexed(h, "/local/quay/almanac");
    await indexed(h, "/local/quay/ledger", { headers: reader });
  });

  it.each([...otherNamesOf("quay", "almanac"), ...otherNamesOf("quay", "ledger")])(
    "is answered as a name that is nothing, with a credential and without: %s",
    async (other) => {
      // A name the directory holds nothing by, under the owner as the address spells it: what a
      // credential reaches of the one it reaches of the other.
      const nothing = `${other.slice(0, other.lastIndexOf("/"))}/nothing`;
      expect(await answers(h, other)).toEqual(await answers(h, nothing));
      for (const credential of [reader, owners]) {
        expect(await answers(h, other, credential)).toEqual(await answers(h, nothing, credential));
      }
      const [mount] = await answers(h, other);
      expect(mount?.status).toBe(404);
    },
  );

  it("is written down, listed and found by a search under the names of its folders alone", async () => {
    for (const other of [...otherNamesOf("quay", "almanac"), ...otherNamesOf("quay", "ledger")]) {
      await answers(h, other);
      await answers(h, other, owners);
    }
    const rows = await listLocalRepositories(testDatabase.database, "quay");
    expect(rows.map((row) => `${row.owner}/${row.name}`).sort()).toEqual([
      "quay/almanac",
      "quay/ledger",
    ]);
    for (const owner of ["QUAY", "quay."]) {
      expect(await listLocalRepositories(testDatabase.database, owner)).toEqual([]);
    }
    for (const headers of [{}, reader]) {
      const listing = await h.request("/api/v1/packs", { headers });
      const listed = restPacksSchema.parse(await listing.json()).items.map((item) => item.address);
      const search = await h.request("/api/v1/search?query=ford", { headers });
      const body = restSearchSchema.parse(await search.json());
      if (body.status !== "ready") throw new Error("the search did not answer");
      const found = body.items.map((item) => item.address).sort();
      const read =
        "authorization" in headers
          ? ["/local/quay/almanac", "/local/quay/ledger"]
          : ["/local/quay/almanac"];
      expect(listed).toEqual(read);
      expect(found).toEqual(read);
    }
  });
});

describe("publishing under names the directory holds something else by", () => {
  /** An installation with a token that publishes anywhere in its directory, and a publish with it. */
  async function publishing() {
    const h = installation();
    const publisher = bearer(
      (await packToken(h, { address: "/local", may: "publish", expiresInDays: null })).token,
    );
    const put = async (address: string, sentence: string) =>
      h.request(`/api/v1/packs${address}`, {
        method: "PUT",
        headers: publisher,
        body: await tarOf(packWithOriginal("Charts", sentence)),
      });
    return { h, publisher, put };
  }

  it("is refused where a file is by them, with nothing changed and nothing left behind", async () => {
    const { h, put } = await publishing();
    mkdirSync(join(h.root, "pier"));
    writeFileSync(join(h.root, "pier", "notes"), "a file, not a pack\n");
    writeFileSync(join(h.root, "wharf"), "a file, not an owner\n");
    for (const address of ["/local/pier/notes", "/local/wharf/notes"]) {
      const answer = await put(address, "The east quay floods first.");
      expect(answer.status, address).toBe(409);
      expect(await codeOf(answer)).toBe("publish.name_taken");
      expect((await h.request(`/api/v1/mounts${address}`)).status).toBe(404);
    }
    expect(readFileSync(join(h.root, "pier", "notes"), "utf8")).toBe("a file, not a pack\n");
    expect(readFileSync(join(h.root, "wharf"), "utf8")).toBe("a file, not an owner\n");
    expect(readdirSync(join(h.root, CORNER, "staging"))).toEqual([]);
    expect(existsSync(join(h.root, CORNER, "swapping", "pier", "notes.json"))).toBe(false);
  });

  it.each([
    ["/local/PIER/charts", "PIER", "charts"],
    ["/local/pier/Charts", "pier", "Charts"],
  ])(
    "leaves a pack and what is kept of it as they are, under a name like its own: %s",
    async (other, owner, name) => {
      const { h, publisher, put } = await publishing();
      const charts = "/local/pier/charts";
      expect((await put(charts, "The east quay floods first.")).status).toBe(200);
      expect((await put(charts, "The west quay floods last.")).status).toBe(200);
      const readBack = async () => {
        const response = await h.request(`/api/v1/packs${charts}`, { headers: publisher });
        expect(response.status).toBe(200);
        return restPackSchema.parse(await response.json());
      };
      const before = await readBack();
      expect(before.versions).toHaveLength(1);
      const kept = before.versions[0]?.id ?? "";

      // Under the other name there is no pack to read back, to put a version back of or to withdraw.
      const read = await h.request(`/api/v1/packs${other}`, { headers: publisher });
      expect(read.status).toBe(404);
      expect(await codeOf(read)).toBe("publish.not_found");
      const archive = await h.request(`/api/v1/packs${other}/archive`, { headers: publisher });
      expect(archive.status).toBe(404);
      const restored = await operator(h, "POST", `/packs${other}/versions/${kept}/restore`);
      expect(restored.status).toBe(404);
      const withdrawn = await operator(h, "DELETE", `/packs${other}`);
      expect(withdrawn.status).toBe(404);

      // A file system that tells the two names apart holds two packs from here on; one that does
      // not holds the first alone, and the publish is told that the name is taken.
      const apart = !existsSync(join(h.root, owner, name));
      const answer = await put(other, "The north quay never floods.");
      if (apart) {
        expect(answer.status).toBe(200);
        expect(readFileSync(join(h.root, owner, name, "docs", "tides.md"), "utf8")).toContain(
          "north quay",
        );
      } else {
        expect(answer.status).toBe(409);
        expect(await codeOf(answer)).toBe("publish.name_taken");
        expect((await h.request(`/api/v1/packs${other}`, { headers: publisher })).status).toBe(404);
      }
      expect(readFileSync(join(h.root, "pier", "charts", "docs", "tides.md"), "utf8")).toContain(
        "west quay",
      );
      expect(await readBack()).toEqual(before);
      // And the pack is published to under its own name as before.
      expect((await put(charts, "The south quay floods at spring tide.")).status).toBe(200);
      expect((await readBack()).versions).toHaveLength(2);
    },
  );
});
