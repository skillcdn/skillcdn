import { describe, expect, it } from "vitest";
import { type SkillDocumentSources, skillDocumentInput } from "./skill-document-sources.js";
import { path } from "./testing/parsed.js";

const SKILL = "---\nname: notes\ndescription: Drafts notes.\n---\n\n# Notes\n\nCollect first.\n\n";

const sources = (over: Partial<SkillDocumentSources> = {}): SkillDocumentSources => ({
  skill: { path: path("skills/notes/SKILL.md"), text: SKILL },
  manifests: [],
  included: [],
  ...over,
});

describe("skillDocumentInput", () => {
  it("takes the rules from the root down, the skill and the files it includes, in that order", () => {
    const input = skillDocumentInput(
      sources({
        manifests: [
          { path: path("SKILLCDN.md"), text: "---\ndescription: D.\n---\n\nAsk first.\n" },
          { path: path("skills/SKILLCDN.md"), text: "---\ndescription: D.\n---\nBe brief.\n" },
        ],
        included: [
          { path: path("skills/notes/z.md"), text: "Last letter.\n" },
          { path: path("docs/a.md"), text: "First letter.\n" },
        ],
      }),
    );
    expect(input).toEqual({
      frontMatter: new Map([
        ["name", "notes"],
        ["description", "Drafts notes."],
      ]),
      sources: [
        "SKILLCDN.md",
        "skills/SKILLCDN.md",
        "skills/notes/SKILL.md",
        "skills/notes/z.md",
        "docs/a.md",
      ],
      rules: [
        { path: "SKILLCDN.md", body: "Ask first." },
        { path: "skills/SKILLCDN.md", body: "Be brief." },
      ],
      body: "# Notes\n\nCollect first.",
      included: [
        { path: "skills/notes/z.md", content: "Last letter.\n" },
        { path: "docs/a.md", content: "First letter.\n" },
      ],
    });
  });

  it("names no manifest among the sources that has no rules", () => {
    const input = skillDocumentInput(
      sources({
        manifests: [
          { path: path("SKILLCDN.md"), text: "---\ndescription: D.\n---\n \n" },
          { path: path("skills/SKILLCDN.md"), text: "Not a manifest.\n" },
        ],
      }),
    );
    expect(input).toMatchObject({ sources: ["skills/notes/SKILL.md"], rules: [] });
  });

  it.each([
    ["no front matter", "# Notes\n"],
    ["front matter that never ends", "---\nname: notes\n"],
    ["front matter that is not YAML", '---\nname: "notes\n---\n'],
  ])("assembles no skill with %s", (_, text) => {
    const skill = { path: path("skills/notes/SKILL.md"), text };
    expect(skillDocumentInput(sources({ skill }))).toBeUndefined();
  });
});
