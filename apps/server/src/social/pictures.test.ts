import { describe, expect, it } from "vitest";
import { standingClock } from "../testing/clock.js";
import { PictureFetcher, rasterImageType } from "./pictures.js";

const bytes = (...values: number[]) => new Uint8Array(values);

const AVATAR = "https://avatars.git.test/u/42";
const MAX_BYTES = 2 * 1024 * 1024;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const image = (body: Uint8Array<ArrayBuffer> | string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "image/png", ...headers } });

/** A fetcher over a host that answers as the test says, and what it was asked. */
function fetcher(answer: () => Response | Promise<Response>) {
  const asked: { readonly url: string; readonly init: RequestInit }[] = [];
  const clock = standingClock();
  const pictures = new PictureFetcher({
    clock,
    fetch: async (url, init) => {
      asked.push({ url, init });
      return answer();
    },
  });
  return { pictures, asked, clock };
}

describe("a picture of the git host", () => {
  it("is fetched without credentials, once for all who ask at once, and kept for a day", async () => {
    const { pictures, asked, clock } = fetcher(() => image(bytes(1, 2, 3)));
    const both = await Promise.all([pictures.get(AVATAR), pictures.get(AVATAR)]);
    expect(both).toEqual([bytes(1, 2, 3), bytes(1, 2, 3)]);
    clock.advance(DAY_MS - 1);
    await pictures.get(AVATAR);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.init.credentials).toBe("omit");
    expect(asked[0]?.init.signal).toBeInstanceOf(AbortSignal);
    clock.advance(1);
    await pictures.get(AVATAR);
    expect(asked).toHaveLength(2);
  });

  it("is an image of no more than two megabytes, by what its answer says and by what it holds", async () => {
    const full = new Uint8Array(MAX_BYTES);
    expect((await fetcher(() => image(full)).pictures.get(AVATAR))?.byteLength).toBe(MAX_BYTES);
    for (const [what, answer] of [
      ["a larger body", () => image(new Uint8Array(MAX_BYTES + 1))],
      ["a larger length", () => image("small", { "content-length": String(MAX_BYTES + 1) })],
      ["a page", () => image("<html>", { "content-type": "text/html" })],
      ["a refusal", () => new Response("no", { status: 404 })],
    ] as const) {
      const { pictures, asked, clock } = fetcher(answer);
      expect(await pictures.get(AVATAR), what).toBeUndefined();
      // Nothing is an answer too: it is kept as long as a picture is.
      clock.advance(DAY_MS - 1);
      expect(await pictures.get(AVATAR), what).toBeUndefined();
      expect(asked, what).toHaveLength(1);
    }
  });

  it("is read no further than it may hold when its answer names no length", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(new Uint8Array(MAX_BYTES / 2));
        if (sent === 64) controller.close();
      },
    });
    const { pictures } = fetcher(
      () => new Response(endless, { headers: { "content-type": "image/png" } }),
    );
    expect(await pictures.get(AVATAR)).toBeUndefined();
    // The one that passes the bound, and the one a stream has ready behind it.
    expect(sent).toBeLessThanOrEqual(4);
  });

  it.each([
    ["does not answer", () => Promise.reject(new TypeError("fetch failed"))],
    ["is out of order", () => new Response("no", { status: 503 })],
    ["is asked too often", () => new Response("no", { status: 429 })],
    [
      "breaks its answer off",
      () =>
        new Response(
          new ReadableStream({ start: (controller) => controller.error(new Error("reset")) }),
          { headers: { "content-type": "image/png" } },
        ),
    ],
  ] as const)("is asked for again in a minute when the host %s", async (_what, failure) => {
    let failing = true;
    const { pictures, asked, clock } = fetcher(() => (failing ? failure() : image(bytes(1))));
    expect(await pictures.get(AVATAR)).toBeUndefined();
    failing = false;
    // Not at once: a host that is down is not asked for every request.
    clock.advance(MINUTE_MS - 1);
    expect(await pictures.get(AVATAR)).toBeUndefined();
    expect(asked).toHaveLength(1);
    clock.advance(1);
    expect(await pictures.get(AVATAR)).toEqual(bytes(1));
  });

  it("is nothing where the URL is not https", async () => {
    const plain = fetcher(() => image("x"));
    expect(await plain.pictures.get("http://avatars.git.test/u/42")).toBeUndefined();
    expect(plain.asked).toEqual([]);
  });
});

describe("rasterImageType", () => {
  it("names a raster image by its first bytes alone", () => {
    expect(rasterImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      "image/png",
    );
    expect(rasterImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe("image/jpeg");
    expect(rasterImageType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("image/gif");
    expect(
      rasterImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56)),
    ).toBe("image/webp");
  });

  it("names nothing else: an SVG, a truncated header, an empty body, a RIFF that is not WebP", () => {
    expect(
      rasterImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")),
    ).toBe(undefined);
    expect(rasterImageType(bytes(0x89, 0x50, 0x4e))).toBe(undefined);
    expect(rasterImageType(bytes())).toBe(undefined);
    expect(rasterImageType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45))).toBe(
      undefined,
    );
  });
});
