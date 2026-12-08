import type { SocialCard } from "@skillcdn/core";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { SocialCardBusyError, SocialCards } from "./cards.js";
import { PictureFetcher } from "./pictures.js";

const CARD: SocialCard = {
  kicker: "Repository",
  title: "acme/skills",
  subtitle: "skills.example/gh/acme/skills",
  description: "The skills Acme's teams share.",
  badges: ["6 skills"],
  verified: false,
  avatar: "https://avatars.example/acme.png",
  siteName: "SkillCDN",
};

/** Cards over a fetch of pictures that waits until the test lets it answer, which it counts. */
function cardsWithHeldPictures(concurrency: number) {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked: string[] = [];
  const pictures = new PictureFetcher({
    fetch: async (url) => {
      asked.push(url);
      await held;
      return new Response(null, { status: 404 });
    },
    clock: { now: () => new Date() },
  });
  const cards = new SocialCards({
    pictures,
    clock: { now: () => new Date() },
    logger: pino({ level: "silent" }),
    fonts: [],
    concurrency,
  });
  return { cards, asked, release };
}

describe("the social cards of a process", () => {
  it("draws a card once for what it shows, whatever asked for it, and names it by that", async () => {
    const { cards, asked, release } = cardsWithHeldPictures(4);
    release();
    const first = await cards.picture(CARD, "a".repeat(40));
    const same = await cards.picture({ ...CARD }, "a".repeat(40));
    expect(same.bytes).toBe(first.bytes);
    expect(same.etag).toBe(first.etag);
    expect(asked).toHaveLength(1);
    // Another commit, or other words, is another card.
    expect((await cards.picture(CARD, "b".repeat(40))).etag).not.toBe(first.etag);
    expect((await cards.picture({ ...CARD, badges: [] }, "a".repeat(40))).etag).not.toBe(
      first.etag,
    );
  });

  it("draws only so many cards at once, joins a card being drawn, and refuses another", async () => {
    const { cards, release } = cardsWithHeldPictures(1);
    const drawing = cards.picture(CARD, "a".repeat(40));
    const joined = cards.picture({ ...CARD }, "a".repeat(40));
    await expect(cards.picture({ ...CARD, title: "acme/other" }, "a".repeat(40))).rejects.toThrow(
      SocialCardBusyError,
    );
    release();
    const [first, second] = await Promise.all([drawing, joined]);
    expect(second.etag).toBe(first.etag);
    // With the draw done, the next card is drawn.
    const other = await cards.picture({ ...CARD, title: "acme/other" }, "a".repeat(40));
    expect(other.etag).not.toBe(first.etag);
  });
});
