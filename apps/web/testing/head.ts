import { onTestFinished, vi } from "vitest";

/**
 * Stands a head in for the browser's document until the test is over: the tags of `markup`, as
 * far as the pages ask for them, one by one by an attribute (`meta[name="…"]`).
 */
export function readsHead(markup: string): void {
  const tags = markup.match(/<\w[^>]*>/g) ?? [];
  vi.stubGlobal("document", {
    querySelector(selector: string) {
      const [, element, attribute] = /^(\w+)\[(.+)\]$/.exec(selector) ?? [];
      const tag = tags.find(
        (one) => one.startsWith(`<${element} `) && one.includes(` ${attribute}`),
      );
      return tag === undefined
        ? null
        : { getAttribute: (name: string) => tag.split(` ${name}="`)[1]?.split('"')[0] ?? null };
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
}
