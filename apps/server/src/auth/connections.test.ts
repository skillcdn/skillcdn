import { describe, expect, it } from "vitest";
import { CONNECT_REQUEST_TTL_MS, connectCommandOf } from "./connections.js";

describe("a request to connect", () => {
  it("waits fifteen minutes for a person", () => {
    expect(CONNECT_REQUEST_TTL_MS).toBe(15 * 60_000);
  });

  it("is read as the command's when its user agent is the command's, with its version and its system", () => {
    expect(connectCommandOf("skillcdn-cli/0.7.0 (node 22.11.0; linux)")).toEqual({
      version: "0.7.0",
      platform: "Linux",
    });
    expect(connectCommandOf("skillcdn-cli/1.2.3-next.4 (node 24.1.0; win32)")).toEqual({
      version: "1.2.3-next.4",
      platform: "Windows",
    });
    expect(connectCommandOf("skillcdn-cli/0.6.5 (node 22.11.0; darwin)")).toEqual({
      version: "0.6.5",
      platform: "macOS",
    });
    // A build that knows no version of its own, on a system nobody listed.
    for (const system of ["sunos", "constructor"]) {
      expect(connectCommandOf(`skillcdn-cli/0 (node 22.11.0; ${system})`), system).toEqual({
        version: null,
        platform: null,
      });
    }
  });

  it("is nobody's in particular for anything else", () => {
    for (const agent of [
      undefined,
      "",
      "skillcdn",
      "curl/8.5.0",
      "node",
      "skillcdn-cli/0.7.0",
      "skillcdn-cli/0.7.0 (node 22.11.0; linux) extra",
      " skillcdn-cli/0.7.0 (node 22.11.0; linux)",
      "skillcdn-cli/<b>1</b> (node 22.11.0; linux)",
      "skillcdn-cli/0.7.0 (node 22.11.0; <script>)",
      "skillcdn-cli/0.7.0 (node 22.11.0; Linux)",
      `skillcdn-cli/${"1".repeat(200)} (node 22.11.0; linux)`,
      `skillcdn-cli/0.7.0 (node ${"(".repeat(150)}; linux)`,
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) skillcdn-cli/0.7.0 (node 22.11.0; linux)",
    ]) {
      expect(connectCommandOf(agent), String(agent).slice(0, 60)).toBeNull();
    }
  });
});
