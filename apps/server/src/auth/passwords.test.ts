import { describe, expect, it } from "vitest";
import {
  createPasswords,
  newOneTimePassword,
  oneTimePasswordAsTyped,
  PASSWORD_COST,
  PasswordsBusyError,
} from "./passwords.js";

// The passwords of the accounts of an installation (ADR-0171): what is kept of one, what it is
// checked against, and the password the server makes.

const SECRET = "a secret for tests, long enough to be one";
const QUICK = { ln: 4, r: 8, p: 1 };

describe("the hash of a password", () => {
  it("is one string that says how it was made, and never holds the password", async () => {
    const passwords = createPasswords({ secret: SECRET, cost: QUICK });
    const stored = await passwords.hash("correct horse battery");
    expect(stored).toMatch(/^\$scrypt\$ln=4,r=8,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(stored).not.toContain("correct");
    // The salt is new each time, so the same password is kept as another string.
    expect(await passwords.hash("correct horse battery")).not.toBe(stored);
  });

  it("is what the password is checked against, and nothing else opens it", async () => {
    const passwords = createPasswords({ secret: SECRET, cost: QUICK });
    const stored = await passwords.hash("correct horse battery");
    expect(await passwords.verify("correct horse battery", stored)).toEqual({
      ok: true,
      stale: false,
    });
    expect(await passwords.verify("correct horse batterz", stored)).toEqual({
      ok: false,
      stale: false,
    });
    expect(await passwords.verify("", stored)).toEqual({ ok: false, stale: false });
  });

  it("is made under the deployment's secret: under another, the password is wrong", async () => {
    const stored = await createPasswords({ secret: SECRET, cost: QUICK }).hash("correct horse");
    const other = createPasswords({ secret: `${SECRET}, but another`, cost: QUICK });
    expect((await other.verify("correct horse", stored)).ok).toBe(false);
  });

  it("is checked at the cost it was made at, and said to be stale at another", async () => {
    const stored = await createPasswords({ secret: SECRET, cost: QUICK }).hash("correct horse");
    const dearer = createPasswords({ secret: SECRET, cost: { ln: 5, r: 8, p: 1 } });
    expect(await dearer.verify("correct horse", stored)).toEqual({ ok: true, stale: true });
    // A wrong password says nothing about the hash.
    expect(await dearer.verify("wrong", stored)).toEqual({ ok: false, stale: false });
  });

  it("costs what is recommended today unless told otherwise", async () => {
    expect(PASSWORD_COST).toEqual({ ln: 15, r: 8, p: 3 });
    const passwords = createPasswords({ secret: SECRET });
    const stored = await passwords.hash("correct horse battery");
    expect(stored.startsWith("$scrypt$ln=15,r=8,p=3$")).toBe(true);
    expect((await passwords.verify("correct horse battery", stored)).ok).toBe(true);
  });

  it("opens nothing when the stored string is not one of these", async () => {
    const passwords = createPasswords({ secret: SECRET, cost: QUICK });
    for (const stored of [
      "",
      "plain",
      "$scrypt$ln=4,r=8,p=1$only-a-salt",
      "$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA",
      // A string does not choose a cost past what is computed here.
      "$scrypt$ln=30,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
      "$scrypt$ln=4,r=99,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
      "$scrypt$ln=0,r=8,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g",
    ]) {
      expect(await passwords.verify("anything", stored)).toEqual({ ok: false, stale: false });
    }
  });

  it("is computed a few at a time, and refused past what may wait", async () => {
    const passwords = createPasswords({ secret: SECRET, cost: QUICK, concurrency: 1 });
    // One runs and sixty-four wait; whatever comes on top is refused at once.
    const asked = Array.from({ length: 70 }, (_, index) =>
      passwords.spend(`guess ${index}`).then(
        () => "done" as const,
        (error: unknown) => error,
      ),
    );
    const outcomes = await Promise.all(asked);
    expect(outcomes.filter((outcome) => outcome === "done")).toHaveLength(65);
    const refused = outcomes.filter((outcome) => outcome !== "done");
    expect(refused).toHaveLength(5);
    expect(refused.every((outcome) => outcome instanceof PasswordsBusyError)).toBe(true);
    // Once they are through, the next has its turn again.
    await expect(passwords.spend("one more")).resolves.toBeUndefined();
  });
});

describe("a password the server makes", () => {
  it("is four groups of five characters nobody reads for each other", () => {
    const made = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const password = newOneTimePassword();
      expect(password).toMatch(/^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/);
      expect(password).not.toMatch(/[01IO]/);
      made.add(password);
    }
    expect(made.size).toBe(200);
  });

  it("is read back in any case, with or without its hyphens, and with spaces", () => {
    expect(oneTimePasswordAsTyped("abcde-fghjk-lmnpq-rstuv")).toBe("ABCDE-FGHJK-LMNPQ-RSTUV");
    expect(oneTimePasswordAsTyped("ABCDEFGHJKLMNPQRSTUV")).toBe("ABCDE-FGHJK-LMNPQ-RSTUV");
    expect(oneTimePasswordAsTyped("  abcde fghjk lmnpq rstuv \n")).toBe("ABCDE-FGHJK-LMNPQ-RSTUV");
    // Anything of another length is left as it was typed.
    expect(oneTimePasswordAsTyped("a password of her own")).toBe("a password of her own");
    expect(oneTimePasswordAsTyped("")).toBe("");
  });
});
