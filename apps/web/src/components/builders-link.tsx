import type { ReactNode } from "react";
import { track } from "../analytics.js";
import { useI18n } from "../i18n/index.js";
import { chatAt, LINKS } from "../site.js";
import styles from "./builders-link.module.css";
import call from "./call.module.css";
import { cx, ExternalIcon } from "./ui.js";

/**
 * The places a visitor leaves for the builders' chat from to join them, each the `id` its
 * `cta_click` carries: the strip of organizations, the builders' own section and the last call
 * of the front page, then the two ways at the top of the start page and the line beside its
 * second step.
 */
export type BuildersPlace =
  "organizations_join" | "builders_join" | "cta_join" | "start_join" | "start_board_join";

/** How it stands: the call to press, the one beside another, or a link in a line of words. */
export type BuildersLook = "primary" | "ghost" | "plain";

/**
 * The way to join the builders: one link wherever it stands, which leaves the site in a tab of
 * its own and counts where it was pressed. It shows where it leads before it is pressed: a link
 * into Discord carries Discord's mark, and as a call its colour, and any other the arrow that
 * every link out of the site has.
 */
export function BuildersLink(props: {
  readonly from: BuildersPlace;
  readonly look: BuildersLook;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const { look } = props;
  const chat = chatAt(LINKS.builders);
  return (
    <a
      className={cx(
        look !== "plain" && call[look],
        chat !== undefined && call[chat],
        props.className,
      )}
      href={LINKS.builders}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => track("cta_click", { id: props.from })}
    >
      {chat !== undefined && <i className={cx(styles.mark, styles[chat])} aria-hidden="true" />}
      {props.children}
      {chat === undefined ? (
        <ExternalIcon />
      ) : (
        <span className="visually-hidden">{` (${t.common.chats[chat]})`}</span>
      )}
    </a>
  );
}
