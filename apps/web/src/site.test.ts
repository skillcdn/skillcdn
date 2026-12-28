import { AUTH_META_NAME } from "@skillcdn/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readsHead } from "../testing/head.js";
import {
  chatAt,
  ORIGIN_META_NAME,
  ORIGIN_PLACEHOLDER,
  readLegalLinks,
  readOrigin,
  readSignIn,
} from "./site.js";

// What a page learns of its deployment from the head the server wrote. A page of the build is
// one file for every deployment, so each of these is there only where the server put it.

describe("what the browser reads of the deployment", () => {
  it.each([
    ["the one the server declares", "https://skills.example", "https://skills.example"],
    ["the page's own where the build was served as it is", ORIGIN_PLACEHOLDER, "http://10.0.0.7"],
    ["the page's own where none is declared", "", "http://10.0.0.7"],
  ])("shows as the origin of an address %s", (_which, declared, origin) => {
    readsHead(`<meta name="${ORIGIN_META_NAME}" content="${declared}">`);
    vi.stubGlobal("window", { location: { origin: "http://10.0.0.7" } });
    expect(readOrigin()).toBe(origin);
  });

  it.each([
    ["at the git host the server names", `<meta name="${AUTH_META_NAME}" content="gh">`, "host"],
    ["with an account of its own", `<meta name="${AUTH_META_NAME}" content="local">`, "local"],
    ["nowhere where the server names no way", "", undefined],
  ])("signs people in %s", (_where, head, way) => {
    // A development server says nothing of it, and is taken to sign people in at a git host.
    vi.stubEnv("DEV", false);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    readsHead(head);
    expect(readSignIn()).toBe(way);
  });

  it("links only the pages and the contact the deployment has", () => {
    readsHead('<link rel="terms-of-service" href="/terms"><link rel="privacy-policy" href="">');
    expect(readLegalLinks()).toEqual({ termsUrl: "/terms" });
    readsHead(
      '<link rel="privacy-policy" href="https://example.com/privacy"><meta name="skillcdn-contact" content="abuse@example.com">',
    );
    expect(readLegalLinks()).toEqual({
      privacyUrl: "https://example.com/privacy",
      contactEmail: "abuse@example.com",
    });
  });
});

describe("the chat an address leads into", () => {
  it.each([
    ["an invitation to Discord", "https://discord.gg/abc", "discord"],
    ["a channel of Discord", "https://discord.com/channels/1/2", "discord"],
    ["a page elsewhere", "https://builders.example/join", undefined],
    ["a page that only names it", "https://discord.gg.example/abc", undefined],
    ["an object's own words", "https://constructor/", undefined],
    ["Discord without encryption", "http://discord.gg/abc", undefined],
  ])("tells %s", (_which, address, chat) => {
    expect(chatAt(address)).toBe(chat);
  });
});
