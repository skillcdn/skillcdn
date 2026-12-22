import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { imageUrl, Markdown, resolveRelativePath } from "./markdown.js";

describe("resolveRelativePath", () => {
  it("resolves links between files of a mount", () => {
    expect(resolveRelativePath("docs", "getting-started.md")).toBe("docs/getting-started.md");
    expect(resolveRelativePath("docs", "./a/../b.md#section")).toBe("docs/b.md");
    expect(resolveRelativePath("skills/notes", "../../README.md?plain=1")).toBe("README.md");
    expect(resolveRelativePath("", "docs/a%20b.md")).toBe("docs/a b.md");
    expect(resolveRelativePath("team/skills", "/docs/shared.md")).toBe("docs/shared.md");
    expect(resolveRelativePath("docs", "%2e%2e/README.md")).toBe("README.md");
  });

  it("refuses what leaves the repository root or is not a plain path", () => {
    for (const href of [
      "../../secret.md",
      "../../../etc/passwd",
      "//example.com/file.md",
      "javascript:alert(1)",
      "%2e%2e/%2e%2e/secret.md",
      "a%2Fb.md",
      "a%5Cb.md",
      "a%00b.md",
      "a\\b.md",
      "%zz.md",
      "",
    ]) {
      expect(resolveRelativePath("docs", href), href).toBeUndefined();
    }
    expect(resolveRelativePath("", "..")).toBeUndefined();
  });
});

describe("imageUrl", () => {
  const host = (path: string) => `https://raw.example/${path}`;

  it("keeps an https picture, and sends a path of the repository to the host", () => {
    expect(imageUrl("https://example.com/a.png", "docs", host)).toBe("https://example.com/a.png");
    expect(imageUrl("../assets/a.png", "docs", host)).toBe("https://raw.example/assets/a.png");
    expect(imageUrl("/assets/a.png", "docs", host)).toBe("https://raw.example/assets/a.png");
  });

  it("loads nothing else", () => {
    for (const source of [
      "http://example.com/a.png",
      "//example.com/a.png",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "../../outside.png",
      "",
      undefined,
    ]) {
      expect(imageUrl(source, "docs", host), String(source)).toBeUndefined();
    }
    // A page with no repository behind it has nowhere to load a path from.
    expect(imageUrl("assets/a.png", "", undefined)).toBeUndefined();
  });
});

describe("Markdown", () => {
  const render = (source: string) =>
    renderToStaticMarkup(
      <Markdown
        source={source}
        baseDirectory="docs"
        under={2}
        fileHref={(path) => `/gh/acme/skills?file=${path}`}
      />,
    );

  it("puts the document's headings under the page's own, at the size they were written at", () => {
    const outline = (source: string, under: 1 | 2 | 3) =>
      renderToStaticMarkup(
        <Markdown source={source} baseDirectory="" under={under} fileHref={(path) => path} />,
      );
    // Under the title of a view: the document's own title is the next level down, and the rest
    // keep their distance from it, down to the deepest level there is.
    const titled = outline("# Title\n\n## Part\n\n### Detail\n\n###### Deep", 2);
    expect(titled).toMatch(/<h3 class="[^"]+">Title<\/h3>/);
    expect(titled).toMatch(/<h4 class="[^"]+">Part<\/h4>/);
    expect(titled).toMatch(/<h5 class="[^"]+">Detail<\/h5>/);
    expect(titled).toMatch(/<h6 class="[^"]+">Deep<\/h6>/);
    expect(titled).not.toContain("<h1");
    // A document that starts with its sections sits just as close under the page's heading.
    const sections = outline("## Scope\n\n### Detail", 1);
    expect(sections).toMatch(/<h2 class="[^"]+">Scope<\/h2>/);
    expect(sections).toMatch(/<h3 class="[^"]+">Detail<\/h3>/);
    expect(outline("## Scope", 3)).toMatch(/<h4 class="[^"]+">Scope<\/h4>/);
    // The size is the written level's: a `##` is dressed the same wherever it lands.
    const classOf = (html: string, text: string) =>
      new RegExp(`<h\\d class="([^"]+)">${text}</h\\d>`).exec(html)?.[1];
    expect(classOf(sections, "Scope")).toBe(classOf(titled, "Part"));
    expect(classOf(sections, "Scope")).not.toBe(classOf(titled, "Title"));
    // A heading inside a quote counts too.
    expect(outline("> # Quoted", 1)).toMatch(/<h2 class="[^"]+">Quoted<\/h2>/);
  });

  it("names a repository file's headings by their place when asked, and never otherwise", () => {
    const numbered = renderToStaticMarkup(
      <Markdown
        source={"# Title\n\n## Part\n\n```\n# not a heading\n```\n\n## Part"}
        baseDirectory=""
        under={2}
        anchors="ordinal"
        fileHref={(path) => path}
      />,
    );
    expect(numbered).toMatch(/<h3 class="[^"]+" id="section-0">Title<\/h3>/);
    expect(numbered).toMatch(/<h4 class="[^"]+" id="section-1">Part<\/h4>/);
    expect(numbered).toMatch(/<h4 class="[^"]+" id="section-2">Part<\/h4>/);
    expect(numbered).not.toContain('id="section-3"');
    expect(render("# Title\n\n## Part")).not.toContain(' id="');
  });

  it("treats repository content as text, never as markup", () => {
    const html = render(
      'Hello <script>alert(1)</script> <img src=x onerror="alert(2)"> <b>bold</b>',
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("lets links go to the web or to files of the mount, and nowhere else", () => {
    const html = render(
      [
        "[web](https://example.com/a)",
        "[mail](mailto:someone@example.com)",
        "[file](guide.md)",
        "[up](../README.md)",
        "[out](../../outside.md)",
        "[script](javascript:alert(1))",
        "[data](data:text/html;base64,PHNjcmlwdD4=)",
        "[vb](vbscript:msgbox)",
        "[elsewhere](//elsewhere.example/a.md)",
        "[anchor](#section)",
      ].join("\n\n"),
    );
    expect(html).toContain(
      'href="https://example.com/a" target="_blank" rel="noopener noreferrer nofollow ugc"',
    );
    expect(html).toContain('href="mailto:someone@example.com"');
    expect(html).toContain('href="/gh/acme/skills?file=docs%2Fguide.md"');
    expect(html).toContain('href="/gh/acme/skills?file=README.md"');
    expect(html).toContain('href="#section"');
    expect(html).not.toContain("outside.md");
    expect(html).not.toMatch(/href="(javascript|data|vbscript):/i);
    expect(html).toContain("<span>script</span>");
    expect(html).toContain("<span>elsewhere</span>");
  });

  it("does not link references that the server marks outside the connection", () => {
    const html = renderToStaticMarkup(
      <Markdown
        source="[Shared](/shared/guide.md)"
        baseDirectory="team/skills"
        under={2}
        fileHref={(path) => `/gh/acme/skills/team?file=${path}`}
        references={[
          { href: "/shared/guide.md", path: "shared/guide.md", status: "outside_mount" },
        ]}
      />,
    );
    expect(html).toContain("Shared");
    expect(html).not.toContain("href=");
  });

  it("shows pictures from the web and from the host, lazily and without a referrer", () => {
    const html = renderToStaticMarkup(
      <Markdown
        source={[
          "![a diagram](https://example.com/pixel.png)",
          "![local](../assets/local.png)",
          "![plain](http://example.com/plain.png)",
          "![inline](data:image/png;base64,AAAA)",
          "![out](../../outside.png)",
        ].join("\n\n")}
        baseDirectory="docs"
        under={2}
        fileHref={(path) => `/gh/acme/skills?file=${path}`}
        imageSrc={(path) => `https://raw.example/acme/skills/abc/${path}`}
      />,
    );
    const images = html.match(/<img [^>]+>/g) ?? [];
    expect(images).toHaveLength(2);
    expect(images[0]).toContain('src="https://example.com/pixel.png"');
    expect(images[0]).toContain('alt="a diagram"');
    expect(images[1]).toContain('src="https://raw.example/acme/skills/abc/assets/local.png"');
    for (const image of images) {
      expect(image).toContain('loading="lazy"');
      expect(image).toContain('referrerPolicy="no-referrer"');
    }
    // Anything else stands as its text: another scheme, a path that leaves the repository.
    expect(html).not.toContain("plain.png");
    expect(html).not.toContain("data:image");
    expect(html).not.toContain("outside.png");
    for (const text of ["plain", "inline", "out"]) {
      expect(html).toMatch(new RegExp(`<span class="[^"]*">${text}</span>`));
    }
  });

  it("shows a picture of the repository as its text where there is no host to load it from", () => {
    // A page of the deployment's own has no repository behind it.
    const html = render("![a diagram](assets/local.png) ![web](https://example.com/pixel.png)");
    expect(html).not.toContain("local.png");
    expect(html).toContain("a diagram");
    expect(html).toContain('<img src="https://example.com/pixel.png"');
  });

  it("renders tables and task lists", () => {
    const html = render("| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n");
    expect(html).toContain("<table>");
    expect(html).toContain('type="checkbox"');
  });
});
