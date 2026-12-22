import { describe, expect, it } from "vitest";
import { markupOf } from "../../testing/page.js";
import { ApiError } from "../api/client.js";
import { messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { ErrorCallout } from "./error-callout.js";

const render = (language: Language, error: ApiError): string =>
  markupOf(<ErrorCallout error={error} onRetry={() => {}} />, { language });

describe("what a person is told of a failed request", () => {
  it.each(LANGUAGES)(
    "says in %s that too much was asked in a short time, and offers to try again",
    (language) => {
      const t = messagesFor(language);
      const limited = t.errors.codes["request.limited"];
      // The sentence is the pack's own: the server's, which names the seconds, is for an agent.
      const html = render(
        language,
        new ApiError(429, "request.limited", "Too many requests. Try again in 40 seconds.", {
          retryAfterSeconds: 40,
        }),
      );
      expect(html).toContain(limited.title);
      expect(html).toContain(limited.body);
      expect(html).not.toContain("40 seconds");
      expect(html).toContain(`>${t.common.retry}</button>`);
    },
  );

  it("offers to try again what may pass with time, and not what is not there", () => {
    const offered = (status: number, code: string): boolean =>
      render("en", new ApiError(status, code, "")).includes("<button");
    expect(offered(0, "network")).toBe(true);
    expect(offered(503, "search.busy")).toBe(true);
    expect(offered(429, "request.limited")).toBe(true);
    expect(offered(404, "mount.repo_not_found")).toBe(false);
    expect(offered(400, "request.invalid")).toBe(false);
  });

  it("says what it does not know in words of its own, never in the server's", () => {
    const t = messagesFor("en");
    const odd = render("en", new ApiError(418, "teapot.<b>short</b>", "I am a <b>teapot</b>."));
    expect(odd).toContain(t.errors.title);
    expect(odd).toContain(t.errors.generic);
    expect(odd).not.toContain("teapot");
    // A server that was not reached is told from one that answered with something unknown.
    const away = render("en", new ApiError(0, "network", "Failed to fetch"));
    expect(away).toContain(t.errors.network);
    expect(away).not.toContain("Failed to fetch");
  });
});
