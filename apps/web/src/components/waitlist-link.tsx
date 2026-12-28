import type { ReactNode } from "react";
import { track } from "../analytics.js";
import { LINKS } from "../site.js";

/**
 * The places a visitor leaves for the waitlist of the builders' beta from, each the `id` its
 * `cta_click` carries: the strip of organizations, the builders' own section and the last call
 * of the front page, then the two ways at the top of the start page and the line beside its
 * second step.
 */
export type WaitlistPlace =
  "organizations_join" | "builders_join" | "cta_join" | "start_join" | "start_board_join";

/**
 * The way to the waitlist of the builders' beta: one link wherever it stands, which leaves the
 * site in a tab of its own and counts where it was pressed. How it looks is the caller's; the
 * big ones take a call of `call.module.css`.
 */
export function WaitlistLink(props: {
  readonly from: WaitlistPlace;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <a
      className={props.className}
      href={LINKS.builders}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => track("cta_click", { id: props.from })}
    >
      {props.children}
    </a>
  );
}
