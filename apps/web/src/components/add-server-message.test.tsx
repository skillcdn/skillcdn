import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { AddServerMessage, packServerOf } from "./add-server-message.js";

const ORIGIN = "http://packs.example.test";
const TOKEN = `scdn_pack_${"t".repeat(32)}`;

function render(language: Language, address: string): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <AddServerMessage origin={ORIGIN} address={address} token={TOKEN} />
    </I18nContext>,
  );
}

const unescaped = (html: string): string =>
  html.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">");

describe("the sentence for an agent that adds an MCP server itself", () => {
  it.each(LANGUAGES)(
    "names the pack's server and the header with the token, to copy, in %s",
    (language) => {
      const words = messagesFor(language).connect.addServer;
      const html = unescaped(render(language, "/local/harbour/tides"));
      const sentence = words.text(`${ORIGIN}/local/harbour/tides`, TOKEN);
      expect(html).toContain(words.lead);
      expect(html).toContain(sentence);
      expect(sentence).toContain(`Authorization: Bearer ${TOKEN}`);
      expect(html).toContain(words.copy);
      // A token of one pack names its server: nothing to fill in.
      expect(html).not.toContain(words.anyPack);
    },
  );

  it.each(LANGUAGES)(
    "leaves the pack's name to fill in where the token reaches more than one, in %s",
    (language) => {
      const words = messagesFor(language).connect.addServer;
      const html = unescaped(render(language, "/local/harbour"));
      expect(html).toContain(words.text(`${ORIGIN}/local/harbour/<name>`, TOKEN));
      expect(html).toContain(words.anyPack);
    },
  );

  it("takes the server a token reaches from its address", () => {
    expect(packServerOf(ORIGIN, "/local/harbour/tides")).toEqual({
      url: `${ORIGIN}/local/harbour/tides`,
      named: true,
    });
    expect(packServerOf(ORIGIN, "/local/harbour")).toEqual({
      url: `${ORIGIN}/local/harbour/<name>`,
      named: false,
    });
    expect(packServerOf(ORIGIN, "/local")).toEqual({
      url: `${ORIGIN}/local/<owner>/<name>`,
      named: false,
    });
  });
});
