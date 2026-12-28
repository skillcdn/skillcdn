import { describe, expect, it } from "vitest";
import {
  parseSecurityContacts,
  parseSecurityPolicy,
  SECURITY_TXT_PATH,
  SECURITY_TXT_VALID_MS,
  securityTxt,
} from "./security-txt.js";

const MAIL = "mailto:security@example.com";
const PAGE = "https://example.com/security";
const NOW = new Date("2026-12-28T10:20:30.987Z");

const LINE_FEED = String.fromCodePoint(10);
const CARRIAGE_RETURN = String.fromCodePoint(13);

describe("the text of security.txt (RFC 9116)", () => {
  it("is at the path the RFC names", () => {
    expect(SECURITY_TXT_PATH).toBe("/.well-known/security.txt");
  });

  it("says every contact in the operator's order, until when it holds, where it is and the policy", () => {
    const text = securityTxt(
      { contacts: [MAIL, PAGE], policy: "https://example.com/policy" },
      { publicUrl: "https://skills.example.com", now: NOW },
    );
    expect(text).toBe(
      [
        "Contact: mailto:security@example.com",
        "Contact: https://example.com/security",
        "Expires: 2027-01-27T10:20:30Z",
        "Canonical: https://skills.example.com/.well-known/security.txt",
        "Policy: https://example.com/policy",
        "",
      ].join(LINE_FEED),
    );
  });

  it("says a contact and until when it holds, and nothing else, where nothing else is known", () => {
    const text = securityTxt(
      { contacts: [MAIL], policy: undefined },
      { publicUrl: undefined, now: NOW },
    );
    expect(text).toBe(`Contact: ${MAIL}${LINE_FEED}Expires: 2027-01-27T10:20:30Z${LINE_FEED}`);
  });

  it("names itself only at an origin of https, which is what the RFC lets the field hold", () => {
    const at = (publicUrl: string | undefined) =>
      securityTxt({ contacts: [MAIL], policy: undefined }, { publicUrl, now: NOW });
    expect(at("https://skills.example.com")).toContain(
      `Canonical: https://skills.example.com${SECURITY_TXT_PATH}${LINE_FEED}`,
    );
    expect(at("http://10.0.0.7:11188")).not.toContain("Canonical");
    expect(at(undefined)).not.toContain("Canonical");
  });

  it("ends every line with a line feed, each field on a line of its own", () => {
    const text = securityTxt(
      { contacts: [MAIL, PAGE], policy: PAGE },
      { publicUrl: "https://skills.example.com", now: NOW },
    );
    expect(text.endsWith(LINE_FEED)).toBe(true);
    expect(text).not.toContain(CARRIAGE_RETURN);
    const lines = text.slice(0, -1).split(LINE_FEED);
    expect(lines.map((line) => line.split(": ")[0])).toEqual([
      "Contact",
      "Contact",
      "Expires",
      "Canonical",
      "Policy",
    ]);
    // The one field the RFC wants exactly once.
    expect(lines.filter((line) => line.startsWith("Expires: "))).toHaveLength(1);
  });

  it.each([
    // A fraction of a second is left out, never rounded up.
    ["2026-12-28T10:20:30.987Z", "2027-01-27T10:20:30Z"],
    ["2026-12-28T10:20:30.000Z", "2027-01-27T10:20:30Z"],
    // Over the end of a year, and over the added day of a leap year.
    ["2026-12-31T23:59:59.999Z", "2027-01-30T23:59:59Z"],
    ["2028-02-01T00:00:00.000Z", "2028-03-02T00:00:00Z"],
    // Whatever zone the process runs in, the time is said in UTC.
    ["2026-06-15T23:30:00+09:00", "2026-07-15T14:30:00Z"],
  ])("asked at %s it holds until %s, thirty days on", (asked, until) => {
    const now = new Date(asked);
    const text = securityTxt(
      { contacts: [MAIL], policy: undefined },
      { publicUrl: undefined, now },
    );
    const expires = /^Expires: (.+)$/m.exec(text)?.[1] ?? "";
    expect(expires).toBe(until);
    // The date and time of the internet (RFC 3339), to the second.
    expect(expires).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const ahead = new Date(expires).getTime() - now.getTime();
    expect(SECURITY_TXT_VALID_MS).toBe(30 * 86_400_000);
    expect(ahead).toBeLessThanOrEqual(SECURITY_TXT_VALID_MS);
    expect(ahead).toBeGreaterThan(SECURITY_TXT_VALID_MS - 1000);
  });
});

describe("SECURITY_CONTACT as written", () => {
  it("is one contact or several, in the order written, each once", () => {
    expect(parseSecurityContacts(MAIL)).toEqual([MAIL]);
    expect(parseSecurityContacts(PAGE)).toEqual([PAGE]);
    expect(parseSecurityContacts(`${PAGE},${MAIL}`)).toEqual([PAGE, MAIL]);
    // Spaces around an entry and an entry left empty are how a list is written by hand, and
    // the line end of the file a value was read from is no part of it.
    expect(parseSecurityContacts(` ${MAIL} , ${PAGE},, `)).toEqual([MAIL, PAGE]);
    expect(parseSecurityContacts(`${MAIL}${CARRIAGE_RETURN}${LINE_FEED}`)).toEqual([MAIL]);
    expect(parseSecurityContacts(`${MAIL},${PAGE},${MAIL}`)).toEqual([MAIL, PAGE]);
  });

  it.each([
    "mailto:security%2Breports@example.com",
    "mailto:security@example.com?subject=Security%20report",
    "https://example.com",
    "https://example.com/security?from=file#report",
    "https://example.com:8443/.well-known/report",
    "https://[2001:db8::7]/security",
    // As long as a link may be: 2000 characters.
    `https://example.com/${"a".repeat(1980)}`,
  ])("takes %s", (contact) => {
    expect(parseSecurityContacts(contact)).toEqual([contact]);
  });

  it("takes as many contacts as anyone would try, and no more", () => {
    const pages = Array.from({ length: 11 }, (_, index) => `${PAGE}/${index}`);
    expect(parseSecurityContacts(pages.slice(0, 10).join(","))).toHaveLength(10);
    expect(parseSecurityContacts(pages.join(","))).toBeUndefined();
  });

  it.each([
    ["nothing", ""],
    ["nothing between commas", " , ,"],
    ["an address without its scheme", "security@example.com"],
    ["a host without its scheme", "example.com/security"],
    ["a page without TLS", "http://example.com/security"],
    ["a telephone number", "tel:+1-201-555-0123"],
    ["a scheme of another kind", "ftp://example.com/security"],
    ["a script", "javascript:alert(1)"],
    ["a document in the value", "data:text/plain,security@example.com"],
    ["a path", "/security"],
    ["a scheme in capitals", "HTTPS://example.com/security"],
    ["a mail scheme in capitals", "Mailto:security@example.com"],
    ["a scheme and nothing else", "https://"],
    ["a mail scheme and nothing else", "mailto:"],
    ["a page with no host", "https:///security"],
    ["a page with no host before its port", "https://:8443/security"],
    ["a page with a name to sign in with", "https://someone@example.com/security"],
    ["a page with a password", `https://:${"p".repeat(8)}@example.com/security`],
    ["a port that is no number", "https://example.com:port/security"],
    ["a host that is no address", "https://[example]/security"],
    ["an address with no name", "mailto:@example.com"],
    ["an address with no domain", "mailto:security@"],
    ["a name with no address", "mailto:security"],
    ["an address with two domains", "mailto:security@example.com@example.org"],
    ["two addresses in one link", "mailto:security@example.com,reports@example.com"],
    ["an address written as a path", "mailto://security@example.com"],
    ["one good contact beside one that is none", `${MAIL},example.com`],
    ["a space inside", "https://example.com/security policy"],
    ["a tab inside", `https://example.com/${String.fromCodePoint(9)}security`],
    ["a second line", `${MAIL}${LINE_FEED}Contact: mailto:other@example.org`],
    [
      "a second line after a carriage return",
      `${MAIL}${CARRIAGE_RETURN}${LINE_FEED}Expires: 2099-01-01T00:00:00Z`,
    ],
    ["a line that ends inside it", `mailto:security${CARRIAGE_RETURN}@example.com`],
    ["a character that ends a string", `${MAIL}${String.fromCodePoint(0)}`],
    ["a letter outside ASCII", `mailto:s${String.fromCodePoint(0xe9)}curity@example.com`],
    ["a host outside ASCII", `https://ex${String.fromCodePoint(0x430)}mple.com/security`],
    ["a character nobody sees", `https://example.com/${String.fromCodePoint(0x200b)}security`],
    ["a character that turns the text around", `${String.fromCodePoint(0x202e)}${MAIL}`],
    ["a backslash", "https://example.com\\security"],
    ["angle brackets around it", `<${MAIL}>`],
    ["quotes around it", `"${PAGE}"`],
    ["a percent sign that escapes nothing", "https://example.com/100%"],
    ["an escape that is no byte", "https://example.com/%zz"],
    ["more than a link holds", `https://example.com/${"a".repeat(1981)}`],
  ])("refuses %s", (_what, written) => {
    expect(parseSecurityContacts(written)).toBeUndefined();
  });
});

describe("SECURITY_POLICY as written", () => {
  it("is one page over TLS", () => {
    expect(parseSecurityPolicy(PAGE)).toBe(PAGE);
    expect(parseSecurityPolicy(` ${PAGE} `)).toBe(PAGE);
  });

  it.each([
    ["nothing", " "],
    ["an address to write to", MAIL],
    ["a page without TLS", "http://example.com/security"],
    ["a host without its scheme", "example.com/security"],
    ["two pages", `${PAGE},https://example.com/disclosure`],
    ["a page with a name to sign in with", "https://someone@example.com/security"],
    ["a second line", `${PAGE}${LINE_FEED}Contact: mailto:other@example.org`],
    ["a space inside", "https://example.com/security policy"],
    ["a character nobody sees", `${PAGE}${String.fromCodePoint(0x200b)}`],
    ["more than a link holds", `https://example.com/${"a".repeat(1981)}`],
  ])("refuses %s", (_what, written) => {
    expect(parseSecurityPolicy(written)).toBeUndefined();
  });
});
