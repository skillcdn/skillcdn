import { useRef } from "react";
import { useI18n } from "../i18n/index.js";
import styles from "./add-server-message.module.css";
import { CopyButton } from "./code-block.js";

/**
 * The MCP server a pack token is given to: the pack's own address where the token reaches one
 * pack, and otherwise the address of a pack under its reach with the name left to fill in,
 * since every pack is a server of its own and an owner or the directory is none.
 */
export function packServerOf(
  origin: string,
  address: string,
): { readonly url: string; readonly named: boolean } {
  const [, , owner, name] = address.split("/");
  if (owner !== undefined && name !== undefined) {
    return { url: `${origin}${address}`, named: true };
  }
  return { url: `${origin}/local/${owner ?? "<owner>"}/<name>`, named: false };
}

/**
 * Right after a pack token is made: one sentence to paste into the chat of an agent that adds
 * an MCP server by itself, with the address and the header the token is sent in. Nothing to
 * install or run; the configuration lines below it are for whoever sets the agent up by hand.
 */
export function AddServerMessage(props: {
  readonly origin: string;
  /** What the token reaches: `/local/<owner>/<name>`, `/local/<owner>` or `/local`. */
  readonly address: string;
  readonly token: string;
}) {
  const { t } = useI18n();
  const words = t.connect.addServer;
  const shown = useRef<HTMLParagraphElement>(null);
  const server = packServerOf(props.origin, props.address);
  const message = words.text(server.url, props.token);
  return (
    <div className={styles.block}>
      <p className={styles.lead}>{words.lead}</p>
      <div className={styles.bubble}>
        <p ref={shown}>{message}</p>
        <CopyButton
          text={message}
          target={shown}
          label={words.copy}
          variant="secondary"
          size="md"
        />
      </div>
      {!server.named && <p className={styles.hint}>{words.anyPack}</p>}
    </div>
  );
}
