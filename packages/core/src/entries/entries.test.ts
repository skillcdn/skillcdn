import { describe, expect, it } from "vitest";
import * as addressModule from "../address.js";
import * as gitRefModule from "../git-ref.js";
import * as everything from "../index.js";
import * as repoPathModule from "../repo-path.js";
import * as accountModule from "../rest/account.js";
import * as contractsModule from "../rest/contracts.js";
import * as errorCodesModule from "../rest/error-codes.js";
import * as legalModule from "../rest/legal.js";
import * as packsModule from "../rest/packs.js";
import * as showcaseModule from "../rest/showcase.js";
import * as resultModule from "../result.js";
import * as shellLineModule from "../shell-line.js";
import * as skillUriModule from "../skill-uri.js";
import * as textSafetyModule from "../text-safety.js";
import * as addressEntry from "./address.js";
import * as restEntry from "./rest.js";

// The narrow entry points (ADR-0140) are parts of the main one: the same values, from the same
// modules, and every public name of the modules they stand for.

const ENTRIES = [
  {
    name: "address",
    entry: addressEntry,
    modules: [
      addressModule,
      gitRefModule,
      repoPathModule,
      resultModule,
      shellLineModule,
      skillUriModule,
      textSafetyModule,
    ],
  },
  {
    name: "rest",
    entry: restEntry,
    modules: [
      accountModule,
      contractsModule,
      errorCodesModule,
      legalModule,
      packsModule,
      showcaseModule,
    ],
  },
] as const;

const exported: Readonly<Record<string, unknown>> = everything;

describe.each(ENTRIES)("@skillcdn/core/$name", ({ entry, modules }) => {
  const names = Object.keys(entry);

  it("exports what the main entry point exports, as the same values", () => {
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name in exported, name).toBe(true);
      expect(entry[name as keyof typeof entry], name).toBe(exported[name]);
    }
  });

  it("exports every public name of the modules it stands for", () => {
    for (const module of modules) {
      for (const name of Object.keys(module)) {
        if (name in exported) expect(names, name).toContain(name);
      }
    }
  });
});
