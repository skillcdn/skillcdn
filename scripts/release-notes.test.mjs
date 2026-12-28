import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesOf, HEAD, sectionOf, sectionsIn, withSection } from "./release-notes.mjs";

const LINK = "[`abc1234`](https://git.example/commit/abc1234)";
const THANKS = "Thanks [@quay-master](https://git.example/quay-master)!";

/** A package's changelog as `changeset version` writes it. */
const changelog = (name, ...sections) => `# ${name}\n\n${sections.join("\n")}`;

const core = changelog(
  "@skillcdn/core",
  `## 0.9.0

### Minor Changes

- ${LINK} ${THANKS} - Breaking: \`berthOf\` takes the quay as its first argument.

  What to do about it: pass the quay.

  - \`@skillcdn/core\`: the argument moved.

### Patch Changes

- [#12](https://git.example/pull/12) ${LINK} ${THANKS} - A berth is listed once.
- ${LINK} ${THANKS} - Deprecated: \`QUAY\` is read as \`QUAYS\` until 0.10.0.
- Updated dependencies [[\`abc1234\`](https://git.example/commit/abc1234)]:
  - @skillcdn/indexer@0.9.0
`,
  `## 0.8.0

### Patch Changes

- An older entry.
`,
);

const cli = changelog(
  "@skillcdn/cli",
  `## 0.9.0

### Minor Changes

- ${LINK} ${THANKS} - Breaking: \`berthOf\` takes the quay as its first argument.

  What to do about it: pass the quay.

  - \`@skillcdn/core\`: the argument moved.

### Patch Changes

- Updated dependencies
  - @skillcdn/core@0.9.0
`,
);

const server = changelog(
  "@skillcdn/server",
  `## 0.9.0

### Patch Changes

- ${LINK} ${THANKS} - Deprecated: \`QUAY\` is read as \`QUAYS\` until 0.10.0.
- An installation keeps its berths through a restart.
`,
);

test("opens a section with what every member's changelog says", () => {
  const said = "Beta. A release keeps its berths.\n\n  Moor again after the upgrade.";
  const written = (name) => ({
    name,
    changelog: changelog(name, `## 0.9.0\n\n### Minor Changes\n\n- ${LINK} ${THANKS} - ${said}\n`),
  });
  const quay = "- Breaking: a berth is named by its quay.\n";
  const members = [written("@skillcdn/core"), written("@skillcdn/server")];
  members[1].changelog = members[1].changelog.replace("- [", `${quay}- [`);
  assert.equal(
    sectionOf(members, "0.9.0"),
    [
      "Beta. A release keeps its berths.\n\nMoor again after the upgrade.\n",
      "### Breaking\n\n- **image** · Breaking: a berth is named by its quay.\n",
    ].join("\n"),
  );
});

test("reads the entries of one version, without the prefix and without the dependency lines", () => {
  assert.deepEqual(entriesOf(core, "0.9.0"), [
    {
      text: "Breaking: `berthOf` takes the quay as its first argument.\n\nWhat to do about it: pass the quay.\n\n- `@skillcdn/core`: the argument moved.",
      commit: LINK,
    },
    { text: "A berth is listed once.", commit: LINK },
    { text: "Deprecated: `QUAY` is read as `QUAYS` until 0.10.0.", commit: LINK },
  ]);
  assert.deepEqual(entriesOf(core, "0.8.0"), [{ text: "An older entry.", commit: undefined }]);
  assert.deepEqual(entriesOf(core, "0.7.0"), []);
});

test("gathers an entry once with what it is of, what takes away first", () => {
  const members = [
    { name: "@skillcdn/core", changelog: core },
    { name: "@skillcdn/cli", changelog: cli },
    {
      name: "@skillcdn/brand",
      changelog: "# @skillcdn/brand\n\n## 0.9.0\n\nNo changes in this release.\n",
    },
    { name: "@skillcdn/server", changelog: server },
  ];
  assert.equal(
    sectionOf(members, "0.9.0"),
    `### Breaking

- **core, cli** (${LINK}) · Breaking: \`berthOf\` takes the quay as its first argument.

  What to do about it: pass the quay.

  - \`@skillcdn/core\`: the argument moved.

### Deprecated

- **core, image** (${LINK}) · Deprecated: \`QUAY\` is read as \`QUAYS\` until 0.10.0.

### Changes

- **core** (${LINK}) · A berth is listed once.

- **image** · An installation keeps its berths through a restart.
`,
  );
  assert.equal(sectionOf(members, "0.7.0"), "No changes in this release.\n");
});

test("writes a section on top, and in the place of the one the file had", () => {
  const first = withSection("", "0.8.0", "### Changes\n\n- **core** · An older entry.\n");
  assert.equal(first, `${HEAD}\n## 0.8.0\n\n### Changes\n\n- **core** · An older entry.\n`);
  const second = withSection(first, "0.9.0", "### Changes\n\n- **cli** · A newer entry.\n");
  assert.deepEqual(
    sectionsIn(second).sections.map((section) => section.version),
    ["0.9.0", "0.8.0"],
  );
  const again = withSection(second, "0.9.0", "### Changes\n\n- **cli** · Said otherwise.\n");
  assert.deepEqual(sectionsIn(again).sections, [
    { version: "0.9.0", body: "### Changes\n\n- **cli** · Said otherwise.\n" },
    { version: "0.8.0", body: "### Changes\n\n- **core** · An older entry.\n" },
  ]);
  // Written twice it is the same file: the check compares it byte for byte.
  assert.equal(withSection(again, "0.9.0", "### Changes\n\n- **cli** · Said otherwise.\n"), again);
});

test("orders releases by their numbers, not by their letters", () => {
  const file = withSection(withSection("", "0.10.0", "a\n"), "0.9.0", "b\n");
  assert.deepEqual(
    sectionsIn(file).sections.map((section) => section.version),
    ["0.10.0", "0.9.0"],
  );
});
