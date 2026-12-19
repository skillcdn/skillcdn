import { describe, expect, it } from "vitest";
import { CLI_INSTALL, DEFAULT_FEATURES, featuresOf } from "./features.js";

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
