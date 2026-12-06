// Fails when a file an agent is handed without asking has grown past what a session should carry
// (ADR-0149): AGENTS.md at the root and in a workspace, CLAUDE.md and the rules under
// .claude/rules/. Every session that works there reads such a file whole, and the longer it is,
// the more of the session it takes and the less of it is followed. What does not fit moves to a
// page the file links, with when to read it (docs/agreement/docs.md). The index of the
// architecture is held to the same, so that it stays an index.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const WARN_BYTES = 8 * 1024;
const FAIL_BYTES = 12 * 1024;
const FAIL_LINES = 200;
// One agent joins the AGENTS.md of every folder from the root down to the one it was started in,
// and adds no further file once the total reaches this.
const CHAIN_BYTES = 32 * 1024;

const HANDED = new Set(["AGENTS.md", "AGENTS.override.md", "CLAUDE.md"]);
const INDEXES = new Set(["docs/architecture.md"]);

function isChecked(file) {
  // A repository kept as a fixture is data: no agent is handed its files.
  if (file.includes("/fixtures/")) return false;
  if (INDEXES.has(file)) return true;
  if (file.startsWith(".claude/rules/")) return file.endsWith(".md");
  return HANDED.has(file.slice(file.lastIndexOf("/") + 1));
}

// A file not yet committed is checked too, so that a new one is measured before its first commit.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file.length > 0 && isChecked(file) && existsSync(file))
  .sort();

const sizes = new Map();
const warnings = [];
const failures = [];
for (const file of files) {
  const content = readFileSync(file);
  const bytes = content.length;
  const lines = content.toString("utf8").replace(/\n$/, "").split("\n").length;
  sizes.set(file, bytes);
  if (bytes > FAIL_BYTES) failures.push(`${file}: ${bytes} bytes, over the ${FAIL_BYTES} allowed`);
  else if (bytes > WARN_BYTES)
    warnings.push(`${file}: ${bytes} bytes, over the ${WARN_BYTES} it should stay under`);
  if (lines > FAIL_LINES) failures.push(`${file}: ${lines} lines, over the ${FAIL_LINES} allowed`);
}

for (const file of files) {
  if (!file.endsWith("AGENTS.md")) continue;
  const folders = file.split("/").slice(0, -1);
  let total = 0;
  for (let depth = 0; depth <= folders.length; depth += 1) {
    total += sizes.get([...folders.slice(0, depth), "AGENTS.md"].join("/")) ?? 0;
  }
  if (total > CHAIN_BYTES) {
    failures.push(
      `${file}: ${total} bytes with the AGENTS.md of the folders above it, over the ${CHAIN_BYTES} read together`,
    );
  }
}

const HOW =
  "move a part to a page the file links, and say there when it is read (docs/agreement/docs.md)";
if (warnings.length > 0)
  process.stderr.write(`agent files: growing long; ${HOW}:\n  ${warnings.join("\n  ")}\n`);
if (failures.length > 0) {
  process.stderr.write(`agent files: too long; ${HOW}:\n  ${failures.join("\n  ")}\n`);
  process.exitCode = 1;
} else {
  const [largest, bytes] = [...sizes].sort((a, b) => b[1] - a[1])[0] ?? ["none", 0];
  process.stdout.write(
    `agent files: ${files.length} files within their size (the largest, ${largest}, ${bytes} bytes)\n`,
  );
}
