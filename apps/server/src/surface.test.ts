import { INDEX_LIMIT_VARIABLES } from "@skillcdn/indexer";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { environmentSchema, SECRET_NAMES, VERSION_FILE_VARIABLE } from "./config/config.js";
import { ROLES } from "./roles.js";
import { expectRecorded } from "./testing/surface.js";

// The settings of the image: every variable the server reads, compared with its record in
// `surface/`. Part of the surface a release may not break without saying so
// (docs/specs/stability.md), printed from what parses the environment at start.

describe("the settings of the image", () => {
  it("reads the variables that are recorded", async () => {
    const said = z.toJSONSchema(environmentSchema, { io: "input", unrepresentable: "any" });
    const required = new Set(said.required ?? []);
    const names = Object.keys(said.properties ?? {});
    // A secret read from a file is put under its name, which the schema then reads.
    expect(SECRET_NAMES.filter((name) => !names.includes(name))).toEqual([]);
    const lines = names.map((name) => {
      const property: unknown = said.properties?.[name];
      const values =
        typeof property === "object" && property !== null && "enum" in property
          ? property.enum
          : undefined;
      return [
        name,
        ...(required.has(name) ? ["required"] : []),
        ...(Array.isArray(values)
          ? [
              `= ${values
                .map((value) => String(value))
                .sort()
                .join(" | ")}`,
            ]
          : []),
      ].join(" ");
    });
    lines.push(
      ...SECRET_NAMES.map((name) => `${name}_FILE (a file that holds ${name})`),
      `${VERSION_FILE_VARIABLE} (a file that holds SERVER_VERSION)`,
      ...INDEX_LIMIT_VARIABLES.map((variable) => `${variable.name} (read by the check role too)`),
    );
    await expectRecorded(
      "environment",
      [
        "The settings of the image: every environment variable the server reads at start",
        "(src/config/config.ts), with `required` for one it does not start without and the",
        "values of one that takes a few. Every role reads them all, except `check`, which",
        "reads the limits of an index alone. deploy/README.md says what each is for.",
      ],
      lines.sort(),
    );
  });
});

// The roles of the image: the commands a compose file and a rollout name it by
// (docs/specs/stability.md, "An installation").
describe("the roles of the image", () => {
  it("runs the roles that are recorded", async () => {
    await expectRecorded(
      "roles",
      [
        "The roles of the image: the container command that selects what a process of the one",
        "image does (src/roles.ts). deploy/README.md says what each is for.",
      ],
      [...ROLES].sort(),
    );
  });
});
