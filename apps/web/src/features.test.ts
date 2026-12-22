import { FEATURE_META_NAMES } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { readsHead } from "../testing/head.js";
import { CLI_INSTALL, DEFAULT_FEATURES, featuresOf, readSiteFeatures } from "./features.js";

describe("the line that installs the command (ADR-0191)", () => {
  it("is the public registry's where a deployment names none", () => {
    expect(CLI_INSTALL).toBe("npm install -g @skillcdn/cli");
    expect(DEFAULT_FEATURES.cliInstall).toBe(CLI_INSTALL);
    expect(featuresOf(undefined).cliInstall).toBe(CLI_INSTALL);
    expect(featuresOf({}).cliInstall).toBe(CLI_INSTALL);
  });

  it("is the deployment's own where it names one line", () => {
    const mirror = "npm install -g @skillcdn/cli --registry https://npm.intra.example";
    expect(featuresOf({ cliInstall: mirror }).cliInstall).toBe(mirror);
    expect(featuresOf({ cliInstall: "x" }).cliInstall).toBe("x");
    expect(featuresOf({ cliInstall: "y".repeat(200) }).cliInstall).toBe("y".repeat(200));
  });

  it.each([
    ["nothing", ""],
    ["two lines", "npm install -g one\nrm -rf two"],
    ["a carriage return", "npm install -g one\rtwo"],
    ["a line past the bound", "y".repeat(201)],
    ["a space before it", " npm install -g @skillcdn/cli"],
    ["a space after it", "npm install -g @skillcdn/cli "],
  ])("falls back to the registry's for %s", (_what, line) => {
    expect(featuresOf({ cliInstall: line }).cliInstall).toBe(CLI_INSTALL);
  });
});

describe("what the browser reads of the deployment's features", () => {
  const head = (tags: Partial<Record<keyof typeof FEATURE_META_NAMES, string>>): string =>
    Object.entries(tags)
      .map(([feature, content]) => {
        const name = FEATURE_META_NAMES[feature as keyof typeof FEATURE_META_NAMES];
        return `<meta name="${name}" content="${content}">`;
      })
      .join("");

  // The first render in the browser has to be the one the server made, or the page is thrown
  // away and drawn again: the words are the ones the server writes (apps/server, web.ts).
  it("is what the server wrote into the head, and the defaults where it wrote nothing", () => {
    readsHead("");
    expect(readSiteFeatures()).toEqual(DEFAULT_FEATURES);
    readsHead(
      head({
        landingSections: "",
        search: "off",
        gitHosts: "none",
        packs: "token",
        console: "https://console.example",
        cliInstall: "npm install -g @skillcdn/cli --registry https://npm.intra.example",
      }),
    );
    expect(readSiteFeatures()).toEqual({
      landingSections: [],
      search: false,
      gitHost: false,
      packs: "token",
      consoleUrl: "https://console.example",
      cliInstall: "npm install -g @skillcdn/cli --registry https://npm.intra.example",
    });
  });

  it("takes a word it does not know for a deployment that holds no packs", () => {
    readsHead(head({ packs: "everything" }));
    expect(readSiteFeatures().packs).toBe("none");
  });
});
