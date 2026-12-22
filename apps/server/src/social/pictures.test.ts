import { describe, expect, it } from "vitest";
import { standingClock } from "../testing/clock.js";
import { PictureFetcher, rasterImageType } from "./pictures.js";

const bytes = (...values: number[]) => new Uint8Array(values);

const AVATAR = "https://avatars.git.test/u/42";
const MAX_BYTES = 2 * 1024 * 1024;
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
      const { pictures, asked } = fetcher(answer);
      expect(await pictures.get(AVATAR), what).toBeUndefined();
      // Nothing is an answer too: the host is not asked again at once.
      expect(await pictures.get(AVATAR), what).toBeUndefined();
      expect(asked, what).toHaveLength(1);
    }
  });

  it("is nothing where the host does not answer, or where the URL is not https", async () => {
    const away = fetcher(() => Promise.reject(new TypeError("fetch failed")));
    expect(await away.pictures.get(AVATAR)).toBeUndefined();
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
