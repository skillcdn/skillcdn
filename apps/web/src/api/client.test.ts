import { afterEach, describe, expect, it, vi } from "vitest";
import { api, onRefusal } from "./client.js";

const { signal } = new AbortController();

/** The server answers everything the pages ask with `status`. */
function answering(status: number): void {
  vi.stubGlobal("fetch", async () =>
    Response.json({ error: { code: "refused", message: "No." } }, { status }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("a refusal", () => {
  it.for([
    { status: 401, told: 1 },
    { status: 403, told: 1 },
    { status: 404, told: 1 },
    { status: 429, told: 0 },
    { status: 500, told: 0 },
    { status: 503, told: 0 },
  ])("of $status is told $told times", async ({ status, told }) => {
    answering(status);
    const refused = vi.fn();
    const stop = onRefusal(refused);
    await expect(api.featured(signal)).rejects.toMatchObject({ status });
    expect(refused.mock.calls).toEqual(told === 0 ? [] : [[status]]);
    stop();
    await expect(api.featured(signal)).rejects.toMatchObject({ status });
    expect(refused).toHaveBeenCalledTimes(told);
  });

  it("of the question who is signed in is told nobody, who would only ask it again", async () => {
    answering(404);
    const refused = vi.fn();
    const stop = onRefusal(refused);
    await expect(api.me(signal)).rejects.toMatchObject({ status: 404 });
    stop();
    expect(refused).not.toHaveBeenCalled();
  });
});
