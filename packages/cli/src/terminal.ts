// What the command writes reaches a terminal or a pipe. Much of it is not the command's own: the
// text of a pack, which anyone who can push to a repository writes, and the messages of a
// deployment. A terminal takes a control character in it as a command of its own: it can set
// the window's title, erase a line or move the cursor back over what was printed, a line to run
// among it, hide text, make a link whose text shows another address, or set the clipboard where
// the terminal allows that. At a terminal such a character is shown as a placeholder; through a
// pipe the text goes on as it is, since an agent or a script reads it as data, byte for byte.

/** What stands for a control character at a terminal: the replacement character, which shows. */
const PLACEHOLDER = String.fromCodePoint(0xfffd);
const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;

/**
 * Whether a terminal takes the character as a command: a C0 control but a tab and a line feed,
 * DEL, or a C1 control, which some terminals take as the start of a sequence as ESC is.
 */
const takenAsCommand = (code: number): boolean =>
  (code <= 0x1f && code !== TAB && code !== LINE_FEED) || (code >= 0x7f && code <= 0x9f);

/**
 * The text as a terminal is to show it: every character it would take as a command replaced by
 * U+FFFD, but a carriage return that ends a line with the line feed after it. Every such
 * character is one UTF-16 unit, so the text is read unit by unit.
 */
export function shownAtTerminal(text: string): string {
  let shown = "";
  let from = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (
      takenAsCommand(code) &&
      !(code === CARRIAGE_RETURN && text.charCodeAt(at + 1) === LINE_FEED)
    ) {
      shown += `${text.slice(from, at)}${PLACEHOLDER}`;
      from = at + 1;
    }
  }
  return from === 0 ? text : `${shown}${text.slice(from)}`;
}
