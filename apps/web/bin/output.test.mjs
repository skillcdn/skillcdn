import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { holdsNothingButABuild } from "./output.mjs";

// The command empties the directory it builds into, so it has to know a build from anything else.

const WEB = join(import.meta.dirname, "..");
const made = [];

/** A directory that holds these names: a directory where one ends with a slash, else a file. */
function holding(...names) {
  const directory = mkdtempSync(join(tmpdir(), "skillcdn-out-"));
  made.push(directory);
  for (const name of names) {
    if (name.endsWith("/")) mkdirSync(join(directory, name));
    else writeFileSync(join(directory, name), "");
  }
  return directory;
}

afterEach(() => {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("the directory a build is written to", () => {
  it.each([
    ["nothing", []],
    ["a build", ["assets/", "routes.json", "index.html", "ko/", "added-by-hand.txt"]],
    ["what a build that was cut short leaves", ["boot.js", "clients/", "hosts/", "og/"]],
  ])("is emptied where it holds %s", (_what, names) => {
    expect(holdsNothingButABuild(holding(...names), WEB)).toBe(true);
  });

  it.each([
    ["files of somebody", ["notes.md"]],
    ["files of somebody beside names the package has", ["boot.js", "og/", "notes.md"]],
    ["a website of somebody", ["index.html", "style.css"]],
  ])("is left alone where it holds %s", (_what, names) => {
    expect(holdsNothingButABuild(holding(...names), WEB)).toBe(false);
  });
});
