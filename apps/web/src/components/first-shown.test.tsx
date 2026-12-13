import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nContext, messagesFor } from "../i18n/index.js";
import { LANGUAGES, type Language } from "../i18n/languages.js";
import { useFirstShown } from "./first-shown.js";

function Listed(props: { readonly items: readonly string[]; readonly page: number }) {
  const page = useFirstShown(props.items, props.page);
  return (
    <>
      <ul>
        {page.shown.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {page.more}
    </>
  );
}

function render(language: Language, items: readonly string[], page: number): string {
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <Listed items={items} page={page} />
    </I18nContext>,
  );
}

const rows = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `row-${index + 1}`);

describe("a list given whole, shown a page at a time", () => {
  it.each(LANGUAGES)(
    "shows the first page and a button that says how many are left, in %s",
    (language) => {
      const html = render(language, rows(25), 10);
      expect(html.match(/<li>/g)).toHaveLength(10);
      expect(html).toContain("<li>row-10</li>");
      expect(html).not.toContain("<li>row-11</li>");
      expect(html).toContain(messagesFor(language).common.showMore(15));
    },
  );

  it("shows a list that fits its first page whole, with no button", () => {
    for (const count of [0, 1, 10]) {
      const html = render("en", rows(count), 10);
      expect(html.match(/<li>/g) ?? []).toHaveLength(count);
      expect(html).not.toContain("<button");
    }
  });

  it("says in Korean how many are left", () => {
    expect(messagesFor("ko").common.showMore(15)).toBe("더 보기 (15개 남음)");
    expect(messagesFor("en").common.showMore(1500)).toBe("Show more (1,500 left)");
  });
});
