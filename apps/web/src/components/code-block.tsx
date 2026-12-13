import { type RefObject, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/index.js";
import styles from "./code-block.module.css";
import { copyKeys, copyText, selectContents } from "./copy.js";
import { Button } from "./ui.js";

const COPIED_FOR_MS = 1600;
/** How long the keys to copy with are named, once nothing else copied: long enough to read. */
const BY_HAND_FOR_MS = 8000;

type Copying =
  | { readonly state: "idle" | "copied" }
  | { readonly state: "by-hand"; readonly keys: string };

export function CopyButton(props: {
  readonly text: string;
  /** What it says before it is pressed. The default is the bare word, for a code block's bar. */
  readonly label?: string;
  readonly variant?: "primary" | "secondary" | "ghost";
  readonly size?: "md" | "sm";
  readonly className?: string;
  /**
   * Where the page shows the text: selected for the person to copy with the keys, where the
   * browser would let nothing copy it (`copyText`).
   */
  readonly target?: RefObject<HTMLElement | null>;
  /** Called once the text is on the clipboard. */
  readonly onCopied?: () => void;
}) {
  const { t } = useI18n();
  const [copying, setCopying] = useState<Copying>({ state: "idle" });

  useEffect(() => {
    if (copying.state === "idle") {
      return;
    }
    const timer = setTimeout(
      () => setCopying({ state: "idle" }),
      copying.state === "copied" ? COPIED_FOR_MS : BY_HAND_FOR_MS,
    );
    return () => clearTimeout(timer);
  }, [copying]);

  return (
    <Button
      size={props.size ?? "sm"}
      variant={props.variant ?? "ghost"}
      className={props.className}
      onClick={() => {
        void copyText(props.text).then((copied) => {
          if (copied) {
            setCopying({ state: "copied" });
            props.onCopied?.();
            return;
          }
          const shown = props.target?.current;
          if (shown !== null && shown !== undefined) {
            selectContents(shown);
          }
          setCopying({ state: "by-hand", keys: copyKeys() });
        });
      }}
    >
      <span aria-live="polite">
        {copying.state === "copied"
          ? t.common.copied
          : copying.state === "by-hand"
            ? t.common.copyWithKeys(copying.keys)
            : (props.label ?? t.common.copy)}
      </span>
    </Button>
  );
}

/** A block of text to read or copy as it is: a URL, a command, a config, a file. */
export function CodeBlock(props: {
  readonly code: string;
  readonly label?: string;
  readonly copy?: boolean;
  /** Called once the code is on the clipboard. */
  readonly onCopied?: () => void;
}) {
  const code = useRef<HTMLElement>(null);
  return (
    <figure className={styles.block}>
      {(props.label !== undefined || props.copy === true) && (
        <figcaption className={styles.bar}>
          <span className={styles.label}>{props.label}</span>
          {props.copy === true && (
            <CopyButton text={props.code} target={code} onCopied={props.onCopied} />
          )}
        </figcaption>
      )}
      <pre className={styles.pre}>
        <code ref={code}>{props.code}</code>
      </pre>
    </figure>
  );
}
