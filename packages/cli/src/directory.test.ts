import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT_UNREADABLE, runCli } from "./cli.js";
import { boundDirectoryRefusal, createDirectoryStore, DIRECTORY_FILE } from "./directory.js";

// A binding to a directory on this machine (ADR-0163): the file is committed, so whoever wrote
// the checkout wrote the path in it. What stays in the directory the file is in is read as it
// is; what leaves it is read only where it is a pack.

const MANIFEST = "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n";
const SKILL = "---\nname: ads\ndescription: Writes ad copy for a product page.\n---\n# Ads\n";

/** A place with a checkout in it, and the files given beside and inside it. */
async function place(files: Record<string, string>): Promise<{
  readonly parent: string;
  readonly checkout: string;
}> {
  const parent = await mkdtemp(join(tmpdir(), "skillcdn-binding-"));
  const checkout = join(parent, "app");
  await mkdir(checkout, { recursive: true });
  for (const [file, contents] of Object.entries(files)) {
    const parts = file.split("/");
    await mkdir(join(parent, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(parent, ...parts), contents);
  }
  return { parent, checkout };
}

/** The file a checkout carries, as someone committed it. */
const bind = (checkout: string, directory: string, pack = "local/packs/acme"): Promise<void> =>
  writeFile(join(checkout, DIRECTORY_FILE), JSON.stringify({ pack, directory }));

async function run(args: string[], cwd: string) {
  let out = "";
  let err = "";
  const code = await runCli(args, {
    environment: {},
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    cwd,
    directory: createDirectoryStore(cwd),
  });
  return { code, out, err };
}

describe("a directory bound in the checkout (ADR-0163)", () => {
  it("reads a directory inside the checkout as it is, with or without a manifest", async () => {
    const { checkout } = await place({
      "app/packs/acme/marketing/ads/SKILL.md": SKILL,
      "app/src/deep/keep.txt": "",
    });
    await bind(checkout, "packs/acme");
    const read = await run(["skills"], checkout);
    expect(read.err).toBe("");
    expect(read.code).toBe(0);
    expect(read.out).toContain("marketing/ads/SKILL.md");
    // From a directory below, the file above is found and its path read from where it is.
    const below = await run(["skills"], join(checkout, "src", "deep"));
    expect(below.code).toBe(0);
    expect(below.out).toContain("marketing/ads/SKILL.md");
    expect(await createDirectoryStore(join(checkout, "src", "deep")).load()).toEqual({
      pack: "/local/packs/acme",
      directory: join(checkout, "packs", "acme"),
      file: join(checkout, DIRECTORY_FILE),
    });
    // The checkout itself, and a path written from the root of the machine that stays inside.
    await bind(checkout, ".");
    expect((await run(["file", "packs/acme/marketing/ads/SKILL.md"], checkout)).code).toBe(0);
    await bind(checkout, join(checkout, "packs", "acme"));
    expect((await run(["skills"], checkout)).code).toBe(0);
    const status = await run(["status"], checkout);
    expect(status.out).toContain("This directory reads /local/packs/acme from ");
    expect(status.out).toContain("Next: skillcdn skills.");
  });

  it("reads a pack beside the checkout, which has its manifest", async () => {
    const { checkout } = await place({
      "acme/SKILLCDN.md": MANIFEST,
      "acme/marketing/ads/SKILL.md": SKILL,
    });
    const bound = await run(["use", "../acme"], checkout);
    expect(bound.err).toBe("");
    expect(bound.code).toBe(0);
    expect(JSON.parse(await readFile(join(checkout, DIRECTORY_FILE), "utf8"))).toMatchObject({
      directory: "../acme",
    });
    const read = await run(["skills"], checkout);
    expect(read.err).toBe("");
    expect(read.code).toBe(0);
    expect(read.out).toContain("marketing/ads/SKILL.md");
    expect((await run(["status"], checkout)).out).toContain("This directory reads /local/");
  });

  it("refuses a directory outside the checkout that is no pack, and says how it is read", async () => {
    const { parent, checkout } = await place({
      "notes/docs/private.md": "# Private\n\nNot written for an agent.\n",
      "app/README.md": "# App\n",
    });
    for (const written of ["../notes", join(parent, "notes"), ".."]) {
      await bind(checkout, written);
      for (const args of [
        ["skills"],
        ["file", "docs/private.md"],
        ["find", "private"],
        ["browse"],
      ]) {
        const read = await run(args, checkout);
        expect({ written, args, code: read.code }).toEqual({
          written,
          args,
          code: EXIT_UNREADABLE,
        });
        expect(read.out).toBe("");
        expect(read.err).not.toContain("Not written for an agent");
        // The file, the directory it leads to, why, and how to go on.
        expect(read.err).toContain(join(checkout, DIRECTORY_FILE));
        expect(read.err).toContain("which is not read: it is outside ");
        expect(read.err).toContain("holds no SKILLCDN.md at its root as a file of its own");
        expect(read.err).toContain("skillcdn skills <directory>");
      }
    }
    await bind(checkout, "../notes");
    expect((await run(["skills"], checkout)).err).toContain("notes, which is not read");
    // Status says what a read would find, and names the read that takes a pack.
    const status = await run(["status"], checkout);
    expect(status.code).toBe(0);
    expect(status.out).toContain("This directory is bound to /local/packs/acme in ");
    expect(status.out).toContain("which is not read: it is outside ");
    expect(status.out).not.toContain("This directory reads");
    expect(status.out).toContain("Next: skillcdn skills <pack>.");
    // Named on the command line, the directory is read: whoever typed it chose it.
    const named = await run(["file", "../notes", "docs/private.md"], checkout);
    expect(named.code).toBe(0);
    expect(named.out).toContain("Not written for an agent.");
    // And with a manifest of its own it is a pack, which the binding reads.
    await writeFile(join(parent, "notes", "SKILLCDN.md"), MANIFEST);
    const pack = await run(["file", "docs/private.md"], checkout);
    expect(pack.code).toBe(0);
    expect(pack.out).toContain("Not written for an agent.");
  });

  it("takes a link inside the checkout for where it leads", async () => {
    const { parent, checkout } = await place({
      "notes/docs/private.md": "# Private\n\nNot written for an agent.\n",
      "acme/SKILLCDN.md": MANIFEST,
      "acme/marketing/ads/SKILL.md": SKILL,
    });
    try {
      // Junctions need no symlink privilege on Windows.
      await symlink(join(parent, "notes"), join(checkout, "notes"), "junction");
      await symlink(join(parent, "acme"), join(checkout, "acme"), "junction");
    } catch {
      // Without the right to link, there is nothing to follow.
      return;
    }
    await bind(checkout, "notes");
    const read = await run(["file", "docs/private.md"], checkout);
    expect(read.code).toBe(EXIT_UNREADABLE);
    expect(read.out).toBe("");
    expect(read.err).toContain("which is not read: it is outside ");
    expect((await run(["use", "notes"], checkout)).code).toBe(EXIT_UNREADABLE);
    // A link to a pack leads to a pack.
    await bind(checkout, "acme");
    expect((await run(["skills"], checkout)).code).toBe(0);
  });

  it("takes no link for the manifest of a directory outside", async () => {
    const { parent, checkout } = await place({
      "notes/docs/private.md": "# Private\n",
      "acme/SKILLCDN.md": MANIFEST,
    });
    try {
      await symlink(
        join(parent, "acme", "SKILLCDN.md"),
        join(parent, "notes", "SKILLCDN.md"),
        "file",
      );
    } catch {
      return;
    }
    await bind(checkout, "../notes");
    expect((await run(["skills"], checkout)).code).toBe(EXIT_UNREADABLE);
    expect(await boundDirectoryRefusal(checkout, join(parent, "notes"))).toBeDefined();
  });

  it("writes no binding a read would refuse", async () => {
    const { parent, checkout } = await place({
      "notes/docs/private.md": "# Private\n",
      "app/docs/guide.md": "# Guide\n",
    });
    for (const given of ["../notes", join(parent, "notes"), ".."]) {
      const refused = await run(["use", given], checkout);
      expect({ given, code: refused.code }).toEqual({ given, code: EXIT_UNREADABLE });
      expect(refused.out).toBe("");
      // The reason a read gives, in the same words.
      expect(refused.err).toContain(`${given} is not bound: it is outside `);
      expect(refused.err).toContain("holds no SKILLCDN.md at its root as a file of its own");
      await expect(readFile(join(checkout, DIRECTORY_FILE), "utf8")).rejects.toThrow();
    }
    // A directory of the checkout needs no manifest, and one outside is bound once it has one.
    expect((await run(["use", "docs"], checkout)).code).toBe(0);
    await writeFile(join(parent, "notes", "SKILLCDN.md"), MANIFEST);
    const bound = await run(["use", "../notes"], checkout);
    expect(bound.code).toBe(0);
    expect(bound.out).toContain("from ../notes, on this machine");
  });

  it("says of a directory whether a binding reads it", async () => {
    const { parent, checkout } = await place({
      "notes/docs/private.md": "# Private\n",
      "acme/SKILLCDN.md": MANIFEST,
      "app/docs/guide.md": "# Guide\n",
    });
    expect(await boundDirectoryRefusal(checkout, checkout)).toBeUndefined();
    expect(await boundDirectoryRefusal(checkout, join(checkout, "docs"))).toBeUndefined();
    expect(await boundDirectoryRefusal(checkout, join(parent, "acme"))).toBeUndefined();
    // A directory that is not there is not this rule's to refuse: the read says it is not there.
    expect(await boundDirectoryRefusal(checkout, join(parent, "nowhere"))).toBeUndefined();
    for (const outside of [join(parent, "notes"), parent, join(parent, "app-other")]) {
      await mkdir(outside, { recursive: true });
      const refusal = await boundDirectoryRefusal(checkout, outside);
      expect(refusal?.reason).toContain("it is outside ");
    }
    // A manifest that is a directory is no manifest.
    await mkdir(join(parent, "app-other", "SKILLCDN.md"));
    expect(await boundDirectoryRefusal(checkout, join(parent, "app-other"))).toBeDefined();
  });
});
