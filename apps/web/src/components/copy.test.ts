import { describe, expect, it } from "vitest";
import { type CopyPage, copyKeys, copyText } from "./copy.js";

const TEXT = "skillcdn login --url http://192.0.2.10:11188 local/harbour/tides";

/**
 * A page as copying sees it: a clipboard or none, and a document whose `execCommand("copy")`
 * copies what a field selected, or refuses.
 */
function fakePage(options: {
  readonly secure: boolean;
  readonly clipboard?: "writes" | "refuses";
  readonly execCommand?: "copies" | "refuses" | "throws";
}) {
  const written: string[] = [];
  const events: string[] = [];
  let selected = "";
  const body: Node[] = [];
  const button = {
    focus: () => events.push("button focused"),
  };
  const document = {
    activeElement: button,
    body: { append: (node: Node) => body.push(node) },
    createElement: (tag: string) => {
      events.push(`created ${tag}`);
      const field = {
        value: "",
        readOnly: false,
        tabIndex: 0,
        className: "",
        setAttribute: () => undefined,
        focus: () => events.push("field focused"),
        select: () => {
          selected = field.value;
        },
        setSelectionRange: () => undefined,
        remove: () => events.push("field removed"),
      };
      return field;
    },
    execCommand: (command: string) => {
      events.push(`execCommand ${command}`);
      if (options.execCommand === "throws") {
        throw new Error("not allowed");
      }
      if (options.execCommand === "refuses") {
        return false;
      }
      written.push(selected);
      return true;
    },
  } as unknown as Document;
  const page: CopyPage = {
    isSecureContext: options.secure,
    clipboard:
      options.clipboard === undefined
        ? undefined
        : {
            writeText: async (text: string) => {
              if (options.clipboard === "refuses") {
                throw new Error("denied");
              }
              written.push(text);
            },
          },
    document,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  };
  return { page, written, events, body };
}

describe("copying a text", () => {
  it("uses the clipboard in a secure context", async () => {
    const { page, written, events } = fakePage({ secure: true, clipboard: "writes" });
    expect(await copyText(TEXT, page)).toBe(true);
    expect(written).toEqual([TEXT]);
    expect(events).toEqual([]);
  });

  it("copies through a hidden field where the page is served over plain HTTP", async () => {
    // A browser gives no clipboard to a page that is not a secure context.
    const { page, written, events, body } = fakePage({ secure: false, execCommand: "copies" });
    expect(await copyText(TEXT, page)).toBe(true);
    expect(written).toEqual([TEXT]);
    expect(body).toHaveLength(1);
    // The field leaves the page, and the focus goes back where it was.
    expect(events).toEqual([
      "created textarea",
      "field focused",
      "execCommand copy",
      "field removed",
      "button focused",
    ]);
  });

  it("copies through a hidden field where the clipboard refuses", async () => {
    const { page, written } = fakePage({
      secure: true,
      clipboard: "refuses",
      execCommand: "copies",
    });
    expect(await copyText(TEXT, page)).toBe(true);
    expect(written).toEqual([TEXT]);
  });

  it("says it did not copy where nothing copies, so the text is selected for the keys", async () => {
    for (const execCommand of ["refuses", "throws"] as const) {
      const { page, written, events } = fakePage({ secure: false, execCommand });
      expect(await copyText(TEXT, page)).toBe(false);
      expect(written).toEqual([]);
      expect(events).toContain("field removed");
    }
  });

  it("names the keys of the machine", () => {
    expect(copyKeys({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("Ctrl+C");
    expect(copyKeys({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("Ctrl+C");
    expect(copyKeys({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" })).toBe("⌘C");
    expect(copyKeys({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" })).toBe(
      "⌘C",
    );
  });
});
