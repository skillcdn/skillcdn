import { expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// The media type a file of a skill is served under goes by the ending of its name, which is the
// author's to choose.

const file = (name: string) =>
  entryOf({
    kind: "other",
    path: `skills/write/${name}`,
    blobSha: name,
    skillDir: "skills/write",
    digest: "0".repeat(64),
  });

it("calls a file by the ending of its name, and one nobody knows plain text", async () => {
  const reader = readerOver(
    createMemoryIndex({
      index: indexOf([
        entryOf({
          kind: "skill",
          path: "skills/write/SKILL.md",
          blobSha: "skill",
          skillDir: "skills/write",
          name: "write",
          description: "Writes.",
          listed: true,
          digest: "0".repeat(64),
        }),
        file("logo.PNG"),
        file("NOTICE"),
        file("notes.constructor"),
        file("run.sh"),
      ]),
      blobs: blobsOf({}),
    }),
  );
  const directory = "skill://gh/acme/skills/skills/write";
  const { entries } = ready(await reader.readDirectory(mountOf("/gh/acme/skills"), directory, 0));
  expect(Object.fromEntries((entries ?? []).map((one) => [one.name, one.mimeType]))).toEqual({
    "SKILL.md": "text/markdown",
    "logo.PNG": "image/png",
    NOTICE: "text/plain",
    "notes.constructor": "text/plain",
    "run.sh": "application/x-sh",
  });
});
