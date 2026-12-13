/**
 * What copying needs of the page: given, so that a test can stand in for a browser. A browser
 * gives `navigator.clipboard` only to a secure context, which a page served over plain HTTP at
 * an address of the network is not (`localhost` is). An installation on a closed network may
 * well be served that way, so every copy goes through here.
 */
export interface CopyPage {
  readonly isSecureContext: boolean;
  readonly clipboard: { writeText(text: string): Promise<void> } | undefined;
  readonly document: Document;
  readonly userAgent: string;
}

const browserPage = (): CopyPage => ({
  isSecureContext: window.isSecureContext,
  clipboard: navigator.clipboard as CopyPage["clipboard"],
  document,
  userAgent: navigator.userAgent,
});

/**
 * Copies a text, from a click, and answers whether it is on the clipboard. Where the page has
 * no clipboard, or the clipboard refuses, the text is copied through a selection of a hidden
 * field, which a browser still allows from a click in any context. Where that fails too, the
 * caller selects the text it shows and says which keys copy it (`copyKeys`).
 */
export async function copyText(text: string, page: CopyPage = browserPage()): Promise<boolean> {
  if (page.isSecureContext && page.clipboard !== undefined) {
    try {
      await page.clipboard.writeText(text);
      return true;
    } catch {
      // Refused, as in a frame without the permission: a selection may still be copied.
    }
  }
  return copyThroughSelection(text, page.document);
}

/**
 * The older way, which needs no secure context: select a hidden field's text and copy it. A
 * browser answers true to `execCommand("copy")` even when nothing is selected, and leaves the
 * clipboard as it was, so the copy counts only from a field that holds the focus with all its
 * text selected; anything less is said as not copied, and the caller has the shown text copied
 * by hand.
 */
function copyThroughSelection(text: string, document: Document): boolean {
  const focused = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.setAttribute("aria-hidden", "true");
  field.className = "visually-hidden";
  // An open modal dialog makes the rest of the page inert, where a field takes no focus: the
  // field goes into the dialog the button was pressed in.
  (focused?.closest("dialog[open]") ?? document.body).append(field);
  field.focus({ preventScroll: true });
  field.select();
  // A browser that does not select a read-only field's text with `select` selects it so. The
  // field's own value is measured, since a field keeps a line's end as one character.
  field.setSelectionRange(0, field.value.length);
  let copied = false;
  if (
    document.activeElement === field &&
    field.selectionStart === 0 &&
    field.selectionEnd === field.value.length
  ) {
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
  }
  field.remove();
  if (focused !== null && "focus" in focused && typeof focused.focus === "function") {
    focused.focus({ preventScroll: true });
  }
  return copied;
}

/** Selects what an element shows, for a person to copy it with the keys. */
export function selectContents(element: Element, document: Document = element.ownerDocument): void {
  const selection = document.getSelection();
  if (selection === null) {
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** The keys that copy a selection on the person's machine, to name them where nothing else copied. */
export function copyKeys(page: Pick<CopyPage, "userAgent"> = browserPage()): string {
  return /Macintosh|Mac OS X|iPhone|iPad|iPod/.test(page.userAgent) ? "⌘C" : "Ctrl+C";
}
