# ADR-0188: A long page of the documentation is published as a page for each of its sections

- Status: Accepted
- Date: 2026-12-19
- Adds to [ADR-0049](0049-the-documentation-is-rendered-into-the-pages-from-the-repositorys-own-files.md) (the documentation is rendered from the repository's own files): what one file of the navigation is published as

## Context

A page of the documentation is one Markdown file of the repository (ADR-0049). The specifications and the deployment's README are long: the longest are two hundred thousand characters and a hundred thousand, and five of them are past sixty thousand. A person scrolls such a page, but a program that fetches it does not get it: a tool that reads a page for an agent keeps the first part and drops the rest, so what the agent is told about the REST API is its conventions and none of its routes. The Markdown beside the page is as long as the page. A search engine, too, has one address for everything the file says.

The files are right as they are. A specification is one contract, read and changed whole, linked by its headings from the code, the decisions and the other specifications, and served a section at a time to an agent that connects the repository as a pack. What is too long is the page made from it.

## Decision

1. **The navigation marks a page `split`, and the build publishes it as several.** Each second-level section of its file is a page of its own at `/docs/<slug>/<section>`, with its Markdown at `/docs/<slug>/<section>.md`, its place in the sitemap and `llms.txt`, and its card. The file stays one file, edited in one place, which every such page names.
2. **A section's path is the id its heading has on the file whole**, the id a link to the file already names, so nothing is written to name it. A heading whose id a path cannot carry fails the build.
3. **A section shorter than 1,000 characters stays on the page.** "Open questions: none" is nothing to find at an address of its own. A page marked `split` with no section long enough fails the build.
4. **The page itself keeps what comes before the sections, their outline and the sections that stayed.** The outline is written by the build: each section with what its first paragraph says, and the headings directly under it. That is what the page's Markdown is too, so a program that fetches it gets a map that fits in one answer.
5. **A link is resolved to where its heading is now**, by the build, as every link already is: a link of another file with a fragment, and a link within the file, lead to the section's page and the id the heading has there, since each page numbers the headings of one name by itself. A link to a heading that does not exist still fails the build.
6. **An address that names a heading on the page still finds it.** The page carries where each heading of the file went, and the browser follows a fragment that names one to the section's page. A fragment is never sent to a server, so nothing but the page can do this.
7. **`llms-full.txt` holds a split page whole**, as its file has it, once, under the page's one address: the file that is every page in one has no reason to cut one up.
8. **A section's page is a page of the documentation in every other way**: the frame in every language around a text in one, listed in the sidebar under its page while that page or one of its sections is open, its title "section · page", and breadcrumbs that pass through the page.

## Consequences

- What is split, as of this decision: the format, the tools, the REST API, permissions and self-hosting. The command's page is the package's README, which the registry shows whole, and stays one page until its length asks otherwise.
- A heading renamed in a split file moves its section's address, as it moves its fragment today. The build fails on the links of the repository that named it; an address outside the repository lands on the page, whose outline lists the section under its new name.
- The second-level headings of a split file are now part of an address, so they are written as one would write a path: short, and not reworded without a reason.
- A deployment built from the published package gets the same pages, since the split is made from the navigation the package carries.
- **Rejected:**
  - splitting the files themselves: a contract in ten files is ten places to keep in step, and every link to it from the code and the decisions would be rewritten for the sake of a web page;
  - a page for every heading of any level: hundreds of pages of a paragraph each, with nothing to say which is the one to read;
  - cutting by length where the text allows: an address that names no heading, and moves whenever a paragraph is added above it;
  - a redirect on the server for an old fragment: a server is never sent one.
