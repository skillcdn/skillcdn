import { describe, expect, it } from "vitest";
import { type ByteStream, decodeText, readUpTo } from "./bytes.js";

/** A body of the chunks given, which breaks off after them where `error` says how. */
function body(chunks: readonly number[][], error?: Error) {
  const did = { read: 0, cancelled: false };
  const stream: ByteStream = {
    getReader: () => ({
      read: async () => {
        const chunk = chunks[did.read];
        did.read += 1;
        if (chunk !== undefined) return { done: false, value: new Uint8Array(chunk) };
        if (error !== undefined) throw error;
        return { done: true };
      },
      cancel: async () => {
        did.cancelled = true;
      },
    }),
  };
  return { stream, did };
}

describe("readUpTo", () => {
  it("reads a body that holds no more than the bound, whole", async () => {
    expect(await readUpTo(body([[1, 2], [], [3]]).stream, 3)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await readUpTo(null, 3)).toEqual(new Uint8Array());
  });

  it("stops where a body passes the bound, and lets go of the rest", async () => {
    const { stream, did } = body([[1, 2], [3, 4], [5], [6]]);
    expect(await readUpTo(stream, 3)).toBeUndefined();
    expect(did).toEqual({ read: 2, cancelled: true });
  });

  it("rejects as a body does that breaks off", async () => {
    await expect(readUpTo(body([[1]], new Error("terminated")).stream, 3)).rejects.toThrow(
      "terminated",
    );
  });
});

describe("decodeText", () => {
  it("decodes UTF-8 and drops a leading byte order mark", () => {
    expect(decodeText(new Uint8Array([0x68, 0xc3, 0xa9, 0x6c, 0x6c, 0x6f]))).toBe("héllo");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(decodeText(new Uint8Array())).toBe("");
  });

  it("refuses what is not text", () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBeUndefined();
    expect(decodeText(new Uint8Array([0x41, 0x00, 0x42]))).toBeUndefined();
    expect(decodeText(new Uint8Array([0xc3]))).toBeUndefined();
  });
});
