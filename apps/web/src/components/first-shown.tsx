import { type ReactNode, useState } from "react";
import { useI18n } from "../i18n/index.js";
import styles from "./first-shown.module.css";
import { Button } from "./ui.js";

// A list the server answers whole, because it bounds it, is shown a short page at a time: its
// first rows, and a button under them for the next page that says how many are not shown yet.
// A list the server does not bound is paged by the server instead, through its cursor.

/** What a page shows of a list given whole: the rows shown, and the button for more, if any. */
export interface FirstShown<T> {
  readonly shown: readonly T[];
  /** The button that shows the next page, or nothing where every row is shown. */
  readonly more: ReactNode;
}

/**
 * The first `page` rows of `items`, and a button that shows `page` more each time. Where `from`
 * changes (a search or a filter that makes it another list), it starts again from the first
 * page. The server and the browser show the same first page.
 */
export function useFirstShown<T>(items: readonly T[], page: number, from = ""): FirstShown<T> {
  const { t } = useI18n();
  const [state, setState] = useState({ from, count: page });
  const count = state.from === from ? state.count : page;
  const left = items.length - count;
  return {
    shown: left > 0 ? items.slice(0, count) : items,
    more:
      left > 0 ? (
        <div className={styles.more}>
          <Button onClick={() => setState({ from, count: count + page })}>
            {t.common.showMore(left)}
          </Button>
        </div>
      ) : null,
  };
}
