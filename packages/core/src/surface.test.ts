import { describe, it } from "vitest";
import type * as z from "zod";
import { ADDRESS_ERROR_CODES, HOST_NAMING_RULES } from "./address.js";
import * as addressEntry from "./entries/address.js";
import * as restEntry from "./entries/rest.js";
import { FORMAT_KEYS } from "./format-keys.js";
import * as frontMatter from "./front-matter.js";
import * as manifestFields from "./manifest-fields.js";
import * as repoManifest from "./repo-manifest.js";
import * as skillManifest from "./skill-manifest.js";
import { schemaLines } from "./testing/schema-lines.js";
import { constantLines, expectRecorded } from "./testing/surface.js";
import * as toolContracts from "./tools/contracts.js";

// What this package declares of the surface a release may not break without saying so
// (docs/specs/stability.md), compared with its records in `surface/`. Nothing here is a list
// kept by hand: each record is printed from what the code itself reads, parses with or exports.

function isSchema(value: unknown): value is z.core.$ZodType {
  return typeof value === "object" && value !== null && "_zod" in value;
}

function isTool(value: unknown): value is { name: string; inputSchema: z.core.$ZodType } {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "inputSchema" in value &&
    isSchema(value.inputSchema)
  );
}

function schemasOf(module: Readonly<Record<string, unknown>>): Record<string, z.core.$ZodType> {
  return Object.fromEntries(
    Object.entries(module).filter((entry): entry is [string, z.core.$ZodType] =>
      isSchema(entry[1]),
    ),
  );
}

describe("the surface this package declares", () => {
  it("names the tools and their inputs as recorded", async () => {
    // Every contract of a tool the module exports: the name a client calls, and what it may send.
    const inputs = Object.fromEntries(
      Object.values<unknown>(toolContracts)
        .filter(isTool)
        .map((tool) => [tool.name, tool.inputSchema]),
    );
    await expectRecorded(
      "tools",
      [
        "The MCP tools as their contracts declare them (src/tools/contracts.ts): the name of each",
        "and the fields of its input. What a server mounts of them is in packages/serve/surface.",
      ],
      schemaLines(inputs),
    );
  });

  it("declares the routes and the bodies of the REST API as recorded", async () => {
    const routes = Object.entries(restEntry.REST_ROUTES)
      .map(([name, path]) => `REST_ROUTES.${name} = ${path}`)
      .sort();
    await expectRecorded(
      "rest",
      [
        "The REST API as @skillcdn/core/rest declares it: where its routes begin, then every",
        "schema of a request or an answer, one field a line, then the code of every error",
        "(src/rest/error-codes.ts). The routes a server answers, with their methods, are in",
        "packages/serve/surface and apps/server/surface.",
      ],
      [
        ...routes,
        "",
        ...schemaLines(schemasOf(restEntry)),
        "",
        ...[...restEntry.REST_ERROR_CODES].sort().map((code) => `error ${code}`),
      ],
    );
  });

  it("reads the keys of the SkillCDN Format as recorded", async () => {
    const keys = Object.entries(FORMAT_KEYS)
      .flatMap(([part, names]) => names.map((name) => `${part}.${name}`))
      .sort();
    await expectRecorded(
      "format",
      [
        "The SkillCDN Format as the parsers read it (src/format-keys.ts): the keys of a front",
        "matter, under `manifest` for SKILLCDN.md, `skill` for SKILL.md and `document` for any",
        "other Markdown file, and `*` for a language tag. Then the bounds on what a file may hold.",
      ],
      [
        ...keys,
        "",
        ...constantLines({ ...frontMatter, ...manifestFields, ...repoManifest, ...skillManifest }),
      ],
    );
  });

  it("declares the constants of the address scheme as recorded", async () => {
    const names = Object.entries(HOST_NAMING_RULES).flatMap(([host, rules]) => [
      `${host}.owner = ${String(rules.owner)}`,
      `${host}.repo = ${String(rules.repo)}`,
      `${host}.caseInsensitive = ${String(rules.caseInsensitive)}`,
    ]);
    await expectRecorded(
      "address",
      [
        "The address scheme as @skillcdn/core/address declares it: its constants, how each host",
        "spells a name, and the codes of what is refused. The grammar itself is held case by",
        "case in src/address.test.ts, src/git-ref.test.ts and src/repo-path.test.ts.",
      ],
      [
        ...constantLines(addressEntry),
        "",
        ...names.sort(),
        "",
        ...[...ADDRESS_ERROR_CODES].sort().map((code) => `error ${code}`),
      ],
    );
  });
});
