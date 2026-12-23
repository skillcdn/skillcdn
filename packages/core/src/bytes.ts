const NUL = String.fromCodePoint(0);

/** The WHATWG decoder every runtime this package runs in provides; typed here so that no platform library is needed. */
interface Utf8Decoder {
  decode(input: Uint8Array): string;
}
const { TextDecoder: Decoder } = globalThis as unknown as {
  TextDecoder: new (label: "utf-8", options: { fatal: true }) => Utf8Decoder;
};

/** A body as `fetch` hands one over, typed here for the same reason. */
export interface ByteStream {
  getReader(): {
    read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array | undefined }>;
    cancel(): Promise<void>;
  };
}

/**
 * A body read up to `maxBytes`, or `undefined` when it holds more: nothing past them is read,
 * whatever length was announced, since `content-length` is a hint and not a promise. Rejects as
 * the body does when it breaks off.
 */
export async function readUpTo(
  body: ByteStream | null,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body?.getReader();
  while (reader !== undefined) {
    const { done, value } = await reader.read();
    if (done || value === undefined) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Bytes as text, or `undefined` when they are not text: invalid UTF-8, or a NUL, which no text
 * file contains and a database text column cannot hold. A leading byte order mark is dropped.
 */
export function decodeText(bytes: Uint8Array): string | undefined {
  let text: string;
  try {
    text = new Decoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  return text.includes(NUL) ? undefined : text;
}
