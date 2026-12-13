import { describe, expect, it } from "vitest";
import { browserRulesOf, parseCorsOrigins, parseHostNames } from "./browser-rules.js";

describe("the origins a deployment lets read", () => {
  it("are any, none, or those listed, each as a browser writes it", () => {
    expect(parseCorsOrigins("*")).toBe("*");
    expect(parseCorsOrigins(" none ")).toEqual([]);
    expect(parseCorsOrigins("https://app.example")).toEqual(["https://app.example"]);
    expect(
      parseCorsOrigins(
        "https://App.Example/, http://10.0.0.7:8080 ,http://[2001:db8::7]:8080,https://app.example:443,http://localhost:3000",
      ),
    ).toEqual([
      "https://app.example",
      "http://10.0.0.7:8080",
      "http://[2001:db8::7]:8080",
      "http://localhost:3000",
    ]);
  });

  it("are nothing else: a word among origins, a path, a wildcard, or what is no origin of the web", () => {
    for (const text of [
      ",",
      "*,https://app.example",
      "none,https://app.example",
      "any",
      "app.example",
      "//app.example",
      "ftp://app.example",
      "app://desk",
      "https://app.example/path",
      "https://app.example/?q=1",
      "https://app.example/#top",
      "https://user@app.example",
      "https://*.example",
      "https://app.example,*.example",
      "https://",
      "null",
    ]) {
      expect({ text, parsed: parseCorsOrigins(text) }).toEqual({ text, parsed: undefined });
    }
  });
});

describe("the names a deployment is told it is reached by", () => {
  it("are host names, in lower case and each once", () => {
    expect(parseHostNames("packs.example")).toEqual(["packs.example"]);
    expect(parseHostNames(" Packs.Example , shelf ,packs.example,xn--bcher-kva.example")).toEqual([
      "packs.example",
      "shelf",
      "xn--bcher-kva.example",
    ]);
  });

  it("are nothing with a scheme, a port, a path or a wildcard", () => {
    for (const text of [
      ",",
      "http://packs.example",
      "packs.example:8080",
      "packs.example/x",
      "*.example",
      "*",
      "packs example",
      "-packs.example",
      "packs..example",
      "packs.example.",
      "[::1]",
      `${"a".repeat(64)}.example`,
    ]) {
      expect({ text, parsed: parseHostNames(text) }).toEqual({ text, parsed: undefined });
    }
  });
});

describe("the rules of a deployment (ADR-0177)", () => {
  it("let a page of any origin read a deployment with a git host, under any name", () => {
    expect(browserRulesOf({ gitHost: true })).toEqual({ corsOrigins: "*", hostNames: undefined });
    expect(browserRulesOf({ gitHost: true, publicUrl: "https://skills.example" })).toEqual({
      corsOrigins: "*",
      hostNames: undefined,
    });
  });

  it("let no page of another origin read a deployment without one, which answers under its own names", () => {
    expect(browserRulesOf({ gitHost: false })).toEqual({ corsOrigins: [], hostNames: [] });
    expect(
      browserRulesOf({
        gitHost: false,
        publicUrl: "http://packs.example:11188",
        allowedHosts: ["shelf", "shelf.lab.example"],
      }),
    ).toEqual({ corsOrigins: [], hostNames: ["packs.example", "shelf", "shelf.lab.example"] });
  });

  it("follow what the deployment says of either, whatever it reads from", () => {
    expect(browserRulesOf({ gitHost: false, corsOrigins: "*" }).corsOrigins).toBe("*");
    expect(
      browserRulesOf({ gitHost: false, corsOrigins: ["https://app.example"] }).corsOrigins,
    ).toEqual(["https://app.example"]);
    expect(browserRulesOf({ gitHost: true, corsOrigins: [] }).corsOrigins).toEqual([]);
    // A deployment with a git host that names hosts has them checked, with that of its URL.
    expect(
      browserRulesOf({
        gitHost: true,
        publicUrl: "https://skills.example",
        allowedHosts: ["skills.internal"],
      }).hostNames,
    ).toEqual(["skills.example", "skills.internal"]);
  });
});
