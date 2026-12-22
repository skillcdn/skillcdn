import { type FetchLike, InferenceError } from "../inference.js";

// An inference server as far as a call can tell: a fetch that answers what the test says and
// remembers what it was asked, and what a call that failed said of it.

/** An answer of JSON. */
export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export interface Asked {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

/** A server that answers every call with `reply`, the first being `nth` 1. */
export function serving(reply: (nth: number) => Response): {
  readonly fetchLike: FetchLike;
  readonly seen: readonly Asked[];
} {
  const seen: Asked[] = [];
  const fetchLike: FetchLike = async (url, init) => {
    seen.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    });
    return reply(seen.length);
  };
  return { fetchLike, seen };
}

/** How a call failed, where it has to fail, and as an error of this package. */
export async function failureOf(work: Promise<unknown>): Promise<InferenceError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof InferenceError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the call to fail");
}

export const codeOf = async (work: Promise<unknown>): Promise<string> =>
  (await failureOf(work)).code;
