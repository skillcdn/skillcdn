import { afterEach, describe, expect, it, vi } from "vitest";
import { markupOf } from "../../testing/page.js";
import { LINKS } from "../site.js";
import { BuildersLink, type BuildersLook } from "./builders-link.js";
import marks from "./builders-link.module.css";
import call from "./call.module.css";

// Where the builders meet may change; what the link shows follows where it leads.

const links = vi.hoisted(() => ({ builders: "" }));
vi.mock("../site.js", async (original) => {
  const site = await original<typeof import("../site.js")>();
  links.builders = site.LINKS.builders;
  return { ...site, LINKS: { ...site.LINKS, ...links } };
});

const render = (look: BuildersLook): string =>
  markupOf(
    <BuildersLink from="cta_join" look={look}>
      Join
    </BuildersLink>,
    { language: "en" },
  );

const leadTo = (address: string) => {
  Object.assign(LINKS, { builders: address });
};

describe("the way to join the builders", () => {
  afterEach(() => leadTo(links.builders));

  it.each(["primary", "ghost", "plain"] as const)(
    "says that it leads into Discord before it is pressed (%s)",
    (look) => {
      leadTo("https://discord.gg/abc");
      const html = render(look);
      expect(html).toContain('href="https://discord.gg/abc" target="_blank" rel="noopener');
      expect(html).toContain(`class="${marks.mark} ${marks.discord}" aria-hidden="true"`);
      expect(html).toContain('Join<span class="visually-hidden"> (Discord)</span>');
      expect(html).toContain(call.discord);
      expect(html).not.toContain("<svg");
    },
  );

  it("is a call of the site's own with the arrow out of it where it leads anywhere else", () => {
    leadTo("https://builders.example/join");
    const html = render("primary");
    expect(html).toContain('href="https://builders.example/join" target="_blank"');
    expect(html).toMatch(/Join<svg/);
    expect(html).toContain(`class="${call.primary}"`);
    expect(html).not.toContain("Discord");
    expect(html).not.toContain(marks.mark);
  });
});
