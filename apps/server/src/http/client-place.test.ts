import { describe, expect, it } from "vitest";
import { MAX_PLACE_LENGTH, normalizePlaceText } from "./client-place.js";

const A_TILDE = String.fromCodePoint(0xe3);
const SAO_PAULO = `S${A_TILDE}o Paulo`;

describe("the name of a place a proxy sends", () => {
  it("is taken as it is written, without the space around it", () => {
    expect(normalizePlaceText("Seoul")).toBe("Seoul");
    expect(normalizePlaceText("  Gyeonggi-do \t")).toBe("Gyeonggi-do");
    expect(normalizePlaceText("Frankfurt am Main")).toBe("Frankfurt am Main");
  });

  it("has valid percent-encoding taken off, and stays as it is where the encoding is not valid", () => {
    expect(normalizePlaceText("S%C3%A3o%20Paulo")).toBe(SAO_PAULO);
    expect(normalizePlaceText("New%20York")).toBe("New York");
    expect(normalizePlaceText("100%")).toBe("100%");
    expect(normalizePlaceText("%E0%A4%A")).toBe("%E0%A4%A");
    expect(normalizePlaceText("%C3%28")).toBe("%C3%28");
  });

  it("is read as UTF-8 when it arrived as the bytes of one, and as it is when it did not", () => {
    const bytes = String.fromCharCode(0x53, 0xc3, 0xa3, 0x6f, 0x20, 0x50, 0x61, 0x75, 0x6c, 0x6f);
    expect(normalizePlaceText(bytes)).toBe(SAO_PAULO);
    // One byte a character that is no UTF-8: the name as the header spelt it.
    expect(normalizePlaceText(SAO_PAULO)).toBe(SAO_PAULO);
  });

  it("loses its control characters, however they were written", () => {
    const nul = String.fromCodePoint(0);
    const del = String.fromCodePoint(0x7f);
    const c1 = String.fromCodePoint(0x85);
    expect(normalizePlaceText(`Seo${nul}ul\r\n`)).toBe("Seoul");
    expect(normalizePlaceText(`${del}Seoul${c1}`)).toBe("Seoul");
    expect(normalizePlaceText("%0D%0ASeoul%00")).toBe("Seoul");
    expect(normalizePlaceText("Se%1Boul")).toBe("Seoul");
  });

  it("is not known when nothing is left of it", () => {
    for (const nothing of ["", "   ", "\t\r\n", "%20%20", "%00%0A", null, undefined]) {
      expect(normalizePlaceText(nothing), JSON.stringify(nothing)).toBeUndefined();
    }
  });

  it("is not known when it carries what no name does", () => {
    const zeroWidth = String.fromCodePoint(0x200b);
    const rightToLeft = String.fromCodePoint(0x202e);
    expect(normalizePlaceText(`Seo${zeroWidth}ul`)).toBeUndefined();
    expect(normalizePlaceText(`${rightToLeft}luoeS`)).toBeUndefined();
    expect(normalizePlaceText("%E2%80%AEluoeS")).toBeUndefined();
    // Half a character outside the Basic Multilingual Plane is no text.
    expect(normalizePlaceText(String.fromCharCode(0xd83d))).toBeUndefined();
  });

  it("is cut to its length in whole characters", () => {
    expect(normalizePlaceText("a".repeat(200))).toBe("a".repeat(MAX_PLACE_LENGTH));
    const globe = String.fromCodePoint(0x1f30d);
    const cut = normalizePlaceText(encodeURIComponent(globe.repeat(MAX_PLACE_LENGTH + 4)));
    expect(cut).toBe(globe.repeat(MAX_PLACE_LENGTH));
    expect(cut?.isWellFormed()).toBe(true);
    expect(normalizePlaceText(`${"a".repeat(MAX_PLACE_LENGTH - 1)} b`)).toBe(
      "a".repeat(MAX_PLACE_LENGTH - 1),
    );
  });

  it("is not read at all past the length of a header that names a place", () => {
    expect(normalizePlaceText("a".repeat(1025))).toBeUndefined();
    expect(normalizePlaceText("%41".repeat(400))).toBeUndefined();
  });

  it("is text and nothing more: markup stays the characters it is", () => {
    expect(normalizePlaceText("<b>Seoul</b>")).toBe("<b>Seoul</b>");
    expect(normalizePlaceText("%3Cscript%3E")).toBe("<script>");
  });
});
