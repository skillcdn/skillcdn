// The examples in the READMEs of the library packages compile (part of `pnpm check`, after the
// build): every `ts` block of such a README is type-checked as a module of its own, against what
// the packages export as they are built and with the options the packages are compiled with. A
// README is what a registry shows and what an agent reads first in node_modules, and an example
// in it is copied as it stands, so one that names an export or an option that is gone is a
// mistake of the package.
//
//   node scripts/check-readme-examples.mjs   (after `pnpm build`)
//
// The modules are written for the time of the check into a directory of the command's package:
// the command is built on every other library, so each of them resolves from there as it does
// for a program that installed them, and the command by its own name.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = join(ROOT, "packages", "cli");
const WORK = join(HOME, ".readme-examples");
const TSC = join(ROOT, "node_modules", "typescript", "bin", "tsc");
const SCOPE = "@skillcdn/";

const command = JSON.parse(readFileSync(join(HOME, "package.json"), "utf8"));
const libraries = [
  ...Object.keys(command.dependencies ?? {}).filter((name) => name.startsWith(SCOPE)),
  command.name,
]
  .map((name) => name.slice(SCOPE.length))
  .sort();

/** The `ts` blocks of a README, each with the line of the file its first line is on. */
function examplesOf(text) {
  const found = [];
  for (const match of text.matchAll(/^```ts\r?\n([\s\S]*?)^```\s*$/gm)) {
    found.push({ code: match[1], line: text.slice(0, match.index).split("\n").length + 1 });
  }
  return found;
}

/** A module per example, by the name of its file. */
const modules = new Map();
for (const library of libraries) {
  const readme = `packages/${library}/README.md`;
  examplesOf(readFileSync(join(ROOT, readme), "utf8")).forEach((example, index) => {
    modules.set(`readme-${library}-${index + 1}.ts`, { ...example, readme });
  });
}
if (modules.size === 0) {
  process.stderr.write("check-readme-examples: the READMEs of the libraries hold no example\n");
  process.exit(1);
}

let result;
rmSync(WORK, { recursive: true, force: true });
try {
  mkdirSync(WORK);
  for (const [file, example] of modules) {
    writeFileSync(join(WORK, file), example.code);
  }
  writeFileSync(
    join(WORK, "tsconfig.json"),
    JSON.stringify({ extends: "../tsconfig.json", include: ["*.ts"] }),
  );
  result = spawnSync(process.execPath, [TSC, "-p", WORK, "--noEmit", "--pretty", "false"], {
    cwd: WORK,
    encoding: "utf8",
  });
} finally {
  rmSync(WORK, { recursive: true, force: true });
}

if (result.status !== 0) {
  // A line of the compiler names a module and a line of it: say the README and its line.
  const said = `${result.stdout}${result.stderr}`
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const at = /^(?:.*[\\/])?(readme-[a-z]+-\d+\.ts)\((\d+),\d+\): (.*)$/.exec(line);
      const example = at === null ? undefined : modules.get(at[1]);
      return example === undefined
        ? line
        : `${example.readme}:${example.line + Number(at[2]) - 1}: ${at[3]}`;
    });
  process.stderr.write(
    `The examples of the READMEs do not compile against the packages as built:\n- ${said.join("\n- ")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `ok: the ${modules.size} examples of the libraries' READMEs compile against the packages\n`,
);
