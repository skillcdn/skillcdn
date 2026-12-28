import type { Messages } from "./i18n/messages/en.js";
import type { FaqItem } from "./i18n/messages/landing-en.js";

/**
 * The questions the front page asks: all of them, less those about the builders where the
 * deployment does not show them. The page, its structured data and `llms.txt` ask the same.
 */
export function landingFaq(t: Messages, builders: boolean): readonly FaqItem[] {
  return t.landing.faq.items.filter((item) => builders || item.for !== "builders");
}
