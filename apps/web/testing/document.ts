import { TEMPLATE_MARKERS } from "../src/entry-server.js";

/** The document of the build with its places for a language, a head and a page, and no more. */
export const TEMPLATE = `<!doctype html>\n${TEMPLATE_MARKERS.htmlLang}<head>${TEMPLATE_MARKERS.head}</head><body>${TEMPLATE_MARKERS.root}</body></html>`;

/** The public origin the tests render a deployment's pages for. */
export const ORIGIN = "https://skills.example";

/** A request for the front page in English, but for what a test asks instead. */
export const request = <T extends object>(asked: T) => ({
  language: "en",
  origin: ORIGIN,
  pathname: "/",
  search: "",
  ...asked,
});

/** How many times a text is in a page. */
export const count = (html: string, text: string): number => html.split(text).length - 1;

/** The opening tag of the button that says `label`, as a page was rendered. */
export function buttonOf(html: string, label: string): string | undefined {
  return html
    .split("<button")
    .slice(1)
    .find((part) => part.slice(0, part.indexOf("</button>")).includes(`>${label}`))
    ?.split(">")[0];
}
