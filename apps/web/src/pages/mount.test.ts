import { parseAddress } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { offersIndexNow } from "./mount.js";

// Who may have an address indexed now is asked of the server for a repository of a git host
// alone (ADR-0064): a pack of the deployment's own directory has no administrator there, and
// asking for one would only be answered as a name that is nothing.

const address = (written: string) => {
  const parsed = parseAddress(written);
  if (!parsed.ok) throw new Error(`not an address: ${written}`);
  return parsed.value;
};

describe("the way to have a pack indexed now", () => {
  it("is asked for on the page of a repository of a git host", () => {
    expect(offersIndexNow(address("/gh/acme/skills"))).toBe(true);
    expect(offersIndexNow(address("/gh/acme/skills@v1"))).toBe(true);
  });

  it("is not asked for on the page of a pack of the directory", () => {
    expect(offersIndexNow(address("/local/handbook/security"))).toBe(false);
  });
});
