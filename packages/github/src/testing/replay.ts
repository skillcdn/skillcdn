import { readFileSync } from "node:fs";
import { GitHostError } from "@skillcdn/core";
import type { FetchLike } from "../http.js";

/** A reply of the host, recorded or written by hand in the shape of a recorded one. */
export interface RecordedResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** What the host's API answered when it was recorded. */
export const fixture: {
  readonly commit: string;
  readonly blob: { readonly path: string; readonly sha: string };
  readonly responses: Readonly<Record<string, RecordedResponse>>;
} = JSON.parse(readFileSync(new URL("../../fixtures/api.json", import.meta.url), "utf8"));

export const BASE_URL = "https://api.github.test";

/** What every host of these tests is made with, next to the `fetch` it is given. */
export const HOST_OPTIONS = {
  baseUrl: BASE_URL,
  userAgent: "skillcdn-test",
  retryBaseDelayMs: 0,
};

export interface SeenRequest {
  /** Method and path, with the origin before the path when it is not the API's. */
  readonly key: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

/**
 * Serves the replies given, then the recorded ones; answers 304 to a matching If-None-Match, and
 * records what it was asked. A request nobody wrote a reply for fails.
 */
export function replay(
  replies: Readonly<Record<string, RecordedResponse | Error | (() => RecordedResponse)>> = {},
) {
  const seen: SeenRequest[] = [];
  const fetchLike: FetchLike = async (input, init) => {
    const url = new URL(input);
    const origin = url.origin === BASE_URL ? "" : url.origin;
    const key = `${init.method} ${origin}${url.pathname}${url.search}`;
    const headers = init.headers as Record<string, string>;
    seen.push({ key, headers, body: typeof init.body === "string" ? init.body : undefined });
    const found = replies[key] ?? fixture.responses[key];
    if (found === undefined) {
      throw new Error(`no reply for ${key}`);
    }
    if (found instanceof Error) {
      throw found;
    }
    const reply = typeof found === "function" ? found() : found;
    if (reply.headers.etag !== undefined && headers["if-none-match"] === reply.headers.etag) {
      return new Response(null, { status: 304, headers: reply.headers });
    }
    return new Response(reply.body, { status: reply.status, headers: reply.headers });
  };
  return { fetchLike, seen };
}

/** A reply whose body breaks off, as one does when its connection is lost. */
export const brokenOff = (status: number): Response =>
  new Response(
    new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) }),
    { status },
  );

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): RecordedResponse {
  return {
    status,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

export async function failureOf(promise: Promise<unknown>): Promise<GitHostError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GitHostError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the call to fail");
}
