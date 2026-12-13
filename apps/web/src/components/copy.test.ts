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
  /** The button pressed is in an open modal dialog, outside which the page is inert. */
  readonly inDialog?: boolean;
  /** The field takes no focus, as one outside an open modal dialog does. */
  readonly fieldInert?: boolean;
}) {
  const written: string[] = [];
  const events: string[] = [];
  let selected = "";
  const body: Node[] = [];
  const dialog: Node[] = [];
  const button = {
    focus: () => {
      document.activeElement = button;
      events.push("button focused");
    },
    closest: (selector: string) =>
      options.inDialog === true && selector === "dialog[open]"
        ? { append: (node: Node) => dialog.push(node) }
        : null,
  };
  const document = {
    activeElement: button as unknown,
    body: { append: (node: Node) => body.push(node) },
    createElement: (tag: string) => {
      events.push(`created ${tag}`);
      const field = {
        value: "",
        readOnly: false,
        tabIndex: 0,
        className: "",
        selectionStart: 0,
        selectionEnd: 0,
        setAttribute: () => undefined,
        focus: () => {
          if (options.fieldInert === true) {
            return;
          }
          document.activeElement = field;
          events.push("field focused");
        },
        select: () => {
          if (document.activeElement !== field) {
            return;
          }
          selected = field.value;
          field.selectionEnd = field.value.length;
        },
        setSelectionRange: (start: number, end: number) => {
          if (document.activeElement !== field) {
            return;
          }
          selected = field.value.slice(start, end);
          field.selectionStart = start;
          field.selectionEnd = end;
        },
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
  };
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
    document: document as unknown as Document,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  };
  return { page, written, events, body, dialog };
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

  it("copies from inside an open modal dialog, outside which nothing takes the focus", async () => {
    const { page, written, body, dialog } = fakePage({
      secure: false,
      execCommand: "copies",
      inDialog: true,
    });
    expect(await copyText(TEXT, page)).toBe(true);
    expect(written).toEqual([TEXT]);
    expect(dialog).toHaveLength(1);
    expect(body).toEqual([]);
  });

  it("says it did not copy where the field took no focus, though the browser would say it did", async () => {
    // A browser answers true to execCommand("copy") with nothing selected, and keeps what the
    // clipboard held: a copy counts only from a field that holds the focus and all its text.
    const { page, written, events } = fakePage({
      secure: false,
      execCommand: "copies",
      fieldInert: true,
    });
    expect(await copyText(TEXT, page)).toBe(false);
    expect(written).toEqual([]);
    expect(events).not.toContain("execCommand copy");
    expect(events).toContain("field removed");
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
