import { createHash } from "node:crypto";
import type { Clock, RestMount, SocialCard } from "@skillcdn/core";
import { SOCIAL_CARD_CONCURRENCY } from "../config/config.js";
import type { Logger } from "../logger.js";
import { drawSocialCard, registerCardFonts } from "./card.js";
import type { PictureFetcher } from "./pictures.js";

// The social previews of addresses (ADR-0032): drawn on demand from the card the web build
// writes for a page, with the owner's picture fetched from the git host, and kept for a while
// under what the card shows, so that a burst of unfurls draws each once (ADR-0157). Only so many
// are drawn at once in a process; past that a card is refused with a time to come back. The
// fetcher is shared with the icon route, so that one fetch of a picture serves both.

/** How long a drawn card is kept, and how many. A card is a hundred kilobytes or so. */
const KEEP_MS = 60 * 60 * 1000;
const MAX_KEPT = 256;

/** Thrown when more cards are being drawn at once than the deployment allows: ask again in a moment. */
export class SocialCardBusyError extends Error {
  readonly code = "social.busy";
  /** How long to wait before asking again, in seconds. */
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds = 2) {
    super("Too many previews are being drawn. Try again in a moment.");
    this.name = "SocialCardBusyError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A card as drawn, and the tag it is answered under. */
export interface DrawnCard {
  readonly bytes: Uint8Array;
  readonly etag: string;
}

interface Kept extends DrawnCard {
  readonly until: number;
}

/**
 * Whether the path of an address names something to draw a card of: the repository always does,
 * a folder of it once its index is ready and holds a skill, a document or a folder under it. A
 * folder the index cannot speak for yet, or that holds nothing, is nothing, so that a path
 * nobody wrote into the repository draws no card (ADR-0157).
 */
export function namesSomething(mount: RestMount): boolean {
  if (mount.path.length === 0) {
    return true;
  }
  const { index } = mount;
  return (
    index.status === "ready" &&
    (index.skillCount > 0 || index.documentCount > 0 || (index.groups?.length ?? 0) > 0)
  );
}

export class SocialCards {
  readonly #pictures: PictureFetcher;
  readonly #clock: Clock;
  readonly #concurrency: number;
  readonly #kept = new Map<string, Kept>();
  readonly #drawing = new Map<string, Promise<DrawnCard>>();

  constructor(options: {
    readonly pictures: PictureFetcher;
    readonly clock: Clock;
    readonly logger: Logger;
    /** The font files of the web build; without them the system's fonts stand in. */
    readonly fonts: readonly string[];
    /** How many cards are drawn at once; {@link SOCIAL_CARD_CONCURRENCY} when left out. */
    readonly concurrency?: number | undefined;
  }) {
    this.#pictures = options.pictures;
    this.#clock = options.clock;
    this.#concurrency = options.concurrency ?? SOCIAL_CARD_CONCURRENCY;
    const { registered } = registerCardFonts(options.fonts);
    if (options.fonts.length > 0 && registered === 0) {
      options.logger.warn(
        { fonts: options.fonts },
        "no font of the web build could be registered; social cards use the system's fonts",
      );
    }
  }

  /**
   * The PNG of `card`, drawn once for what it shows and kept: its words and the picture it
   * names, and `from`, what it was drawn from that its words do not say, such as the commit of
   * an address. However a request was written, the same card is the same picture and the same
   * tag. A card not kept and not being drawn is refused with {@link SocialCardBusyError} while
   * the process draws as many as it may.
   */
  async picture(card: SocialCard, from = ""): Promise<DrawnCard> {
    const key = createHash("sha256")
      .update(JSON.stringify([from, card]))
      .digest("hex");
    const now = this.#clock.now().getTime();
    const kept = this.#kept.get(key);
    if (kept !== undefined && kept.until > now) {
      return kept;
    }
    let drawing = this.#drawing.get(key);
    if (drawing === undefined) {
      if (this.#drawing.size >= this.#concurrency) {
        throw new SocialCardBusyError();
      }
      drawing = this.#draw(key, card).finally(() => this.#drawing.delete(key));
      this.#drawing.set(key, drawing);
    }
    return drawing;
  }

  async #draw(key: string, card: SocialCard): Promise<DrawnCard> {
    // A page with no owner has no picture to fetch; the site's symbol stands in its place.
    const avatar = card.avatar === "" ? undefined : await this.#pictures.get(card.avatar);
    const bytes = await drawSocialCard(card, avatar);
    for (const [oldest] of this.#kept) {
      if (this.#kept.size < MAX_KEPT) break;
      this.#kept.delete(oldest);
    }
    const drawn = { bytes, etag: `"${key}"` };
    this.#kept.set(key, { ...drawn, until: this.#clock.now().getTime() + KEEP_MS });
    return drawn;
  }
}
