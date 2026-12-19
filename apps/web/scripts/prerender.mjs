// The last step of the build. Renders every static page once per language into dist/, plus the
// shell for pages that render in the browser, llms.txt, and routes.json: the manifest that tells
// whatever serves dist/ which file answers which URL in which language (ADR-0009). The bundle that
// renders pages stays in dist/render/ with the document template, so that the server can render
// the view of an address with its data (ADR-0011).
//
// Pages carry a placeholder instead of the public origin; the server fills it in. For a plain
// static host, set SKILLCDN_PUBLIC_URL when building and the origin is written into the files.
//
//   node scripts/prerender.mjs [<the directory of the build>]   (default: dist of this workspace)
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = process.argv[2] === undefined ? join(root, "dist") : resolve(process.argv[2]);
const RENDER_MODULE = "render/entry-server.js";
const TEMPLATE_FILE = "template.html";

const {
  DEFAULT_LANGUAGE,
  DOCS_ROUTES,
  DOCS_SOURCES,
  LANGUAGE_PARAM,
  LANGUAGES,
  ORIGIN_PLACEHOLDER,
  SITE_ROUTES,
  STATIC_PAGES,
  TEMPLATE_MARKERS,
  renderDocument,
  renderLlmsFullTxt,
  renderLlmsGuidesTxt,
  renderLlmsTxt,
  renderNotFound,
  renderPage,
  renderShell,
} = await import(pathToFileURL(join(dist, RENDER_MODULE)).href);

const template = readFileSync(join(dist, "index.html"), "utf8");
for (const marker of Object.values(TEMPLATE_MARKERS)) {
  if (!template.includes(marker)) {
    throw new Error(`index.html lost the marker ${marker}`);
  }
}

const publicUrl = process.env.SKILLCDN_PUBLIC_URL?.replace(/\/+$/, "");
const withOrigin = (text) =>
  publicUrl === undefined || publicUrl === ""
    ? text
    : text
        .replaceAll(ORIGIN_PLACEHOLDER, publicUrl)
        .replaceAll(
          ORIGIN_PLACEHOLDER.replace(/^https?:\/\//, ""),
          publicUrl.replace(/^https?:\/\//, ""),
        );

const suffixOf = (language) => (language === DEFAULT_LANGUAGE ? "" : `.${language}`);

function write(file, content) {
  const target = join(dist, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, withOrigin(content));
}

// A page has one `<title>`, its own: a reader that takes the first of the markup has to find
// that one. A second, drawn inside a picture say, fails the build.
const writePage = (file, page) => {
  const html = renderDocument(template, page);
  const titles = html.match(/<title[\s>]/g) ?? [];
  if (titles.length !== 1) {
    throw new Error(`${file} has ${titles.length} <title> elements, and a page has one`);
  }
  write(file, html);
};

const byLanguage = (fileOf) =>
  Object.fromEntries(LANGUAGES.map((language) => [language, fileOf(language)]));

// The template, kept with its markers, is what the server renders address pages into.
write(TEMPLATE_FILE, template);

const routes = [];
for (const page of STATIC_PAGES) {
  const files = byLanguage((language) => `${page.file}${suffixOf(language)}.html`);
  for (const language of LANGUAGES) {
    writePage(files[language], renderPage(page.path, language));
  }
  routes.push({ path: page.path, files, indexable: page.indexable });
}

// The documentation (ADR-0049): a page per language around a text written in one, the text
// itself as Markdown beside each page, and every page in one file for language models, with
// the guides alone in another that a tool fetching a page returns whole.
for (const page of DOCS_ROUTES) {
  const files = byLanguage((language) => `${page.file}${suffixOf(language)}.html`);
  for (const language of LANGUAGES) {
    writePage(files[language], renderPage(page.path, language));
  }
  routes.push({
    path: page.path,
    files,
    indexable: page.indexable,
    alternates: [...page.alternates],
    // The same text as Markdown, which a request that prefers it gets at this path (ADR-0189).
    ...(page.markdown === undefined ? {} : { markdown: page.markdown }),
  });
}
for (const source of DOCS_SOURCES) {
  write(source.file, source.text);
  routes.push({
    path: source.path,
    files: { [DEFAULT_LANGUAGE]: source.file },
    indexable: false,
    contentType: "text/markdown; charset=utf-8",
    // The page it is the text of: the one a search engine lists.
    canonical: source.canonical,
  });
}
for (const [file, text] of [
  ["llms-full.txt", renderLlmsFullTxt()],
  ["llms-guides.txt", renderLlmsGuidesTxt()],
]) {
  write(file, text);
  routes.push({
    path: `/${file}`,
    files: { [DEFAULT_LANGUAGE]: file },
    indexable: false,
    contentType: "text/plain; charset=utf-8",
  });
}

const llms = byLanguage((language) => `llms${suffixOf(language)}.txt`);
for (const language of LANGUAGES) {
  write(llms[language], renderLlmsTxt(language));
}
routes.push({
  path: "/llms.txt",
  files: llms,
  indexable: false,
  contentType: "text/plain; charset=utf-8",
});

const shell = byLanguage((language) => `shell${suffixOf(language)}.html`);
const notFound = byLanguage((language) => `not-found${suffixOf(language)}.html`);
for (const language of LANGUAGES) {
  writePage(shell[language], renderShell(language));
  writePage(notFound[language], renderNotFound(language));
}
// The pages of the installation's own (ADR-0099): the frame answers each, and the page draws
// itself in the browser. Never one for a sitemap.
for (const page of SITE_ROUTES) {
  routes.push({ path: page.path, files: shell, indexable: false });
}
// What static hosts serve for unknown paths: the shell, so that deep links still open.
cpSync(join(dist, shell[DEFAULT_LANGUAGE]), join(dist, "404.html"));

write(
  "routes.json",
  `${JSON.stringify(
    {
      version: 1,
      defaultLanguage: DEFAULT_LANGUAGE,
      languages: LANGUAGES,
      languageParam: LANGUAGE_PARAM,
      originPlaceholder: ORIGIN_PLACEHOLDER,
      routes,
      shell,
      notFound,
      render: RENDER_MODULE,
      template: TEMPLATE_FILE,
    },
    null,
    2,
  )}\n`,
);

// The faces the server draws social previews with (ADR-0032): the same typeface as the pages,
// unmodified, from the package the pages take it from, under the notice that ships with it.
const fontSource = join(
  dirname(createRequire(import.meta.url).resolve("pretendard/package.json")),
  "dist",
  "public",
  "static",
  "alternative",
);
mkdirSync(join(dist, "fonts"), { recursive: true });
for (const face of ["Pretendard-Regular.ttf", "Pretendard-Bold.ttf"]) {
  cpSync(join(fontSource, face), join(dist, "fonts", face));
}

process.stdout.write(
  `prerendered ${routes.length} routes in ${LANGUAGES.length} languages (${LANGUAGES.join(", ")})\n`,
);
