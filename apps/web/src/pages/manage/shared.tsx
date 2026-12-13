import type { Address, RestDirectoryPacks, RestUser } from "@skillcdn/core";
import { createContext, type ReactNode, useContext, useEffect, useId, useRef } from "react";
import { ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useResource } from "../../api/use-resource.js";
import { CodeBlock } from "../../components/code-block.js";
import { Button, Callout } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import type { Language } from "../../i18n/languages.js";
import type { Messages } from "../../i18n/messages/en.js";
import { type ManageMessages, manageEn } from "../../i18n/messages/manage-en.js";
import { manageKo } from "../../i18n/messages/manage-ko.js";
import styles from "./manage.module.css";

// What the sections of the administrators' pages share (ADR-0175): their words, who is signed
// in, how an answer that says the area is not theirs turns it into nothing, how the server's
// refusals are said, the box a secret is shown in once, and the question before what cannot be
// taken back.

const WORDS: Record<Language, ManageMessages> = { en: manageEn, ko: manageKo };

/** The words of these pages, in the language the page is shown in. */
export function useManageWords(): ManageMessages {
  return WORDS[useI18n().language];
}

export interface ManageContextValue {
  readonly user: RestUser;
  /** The origin of the deployment: what an address is a path of. */
  readonly origin: string;
  /**
   * Turns the area into the page of a path that is nothing when an answer says it is not this
   * person's (no session, or no enabled administrator); says whether it did.
   */
  readonly refuse: (error: ApiError) => boolean;
}

export const ManageContext = createContext<ManageContextValue | undefined>(undefined);

export function useManage(): ManageContextValue {
  const value = useContext(ManageContext);
  if (value === undefined) {
    throw new Error("a section of the administrators' pages is rendered outside them");
  }
  return value;
}

/** Whether an answer says the area is not the person's: nobody signed in, or no administrator. */
export const isNotYours = (error: ApiError): boolean =>
  error.status === 401 || (error.status === 403 && error.code === "manage.forbidden");

/** Whether an answer says the server has no such part: its route is nothing there. */
export const isAbsent = (error: ApiError): boolean =>
  error.status === 404 && error.code === "not_found";

export const failureOf = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, "unknown", "Unexpected failure.");

/** The sentence a refusal is said in: ours where we know its code, else the server's own. */
export function sentenceOf(w: ManageMessages, t: Messages, error: ApiError): string {
  const ours = w.errors[error.code];
  if (ours !== undefined) {
    return ours;
  }
  if (error.code === "network" || error.status === 0) {
    return t.errors.network;
  }
  return error.message === "" ? t.errors.generic : error.message;
}

/**
 * What the server refused or could not do, in its sentence. An answer that says the area is not
 * the person's says nothing here: the area becomes the page of nothing instead.
 */
export function Failure(props: { readonly error: ApiError; readonly onRetry?: () => void }) {
  const { t } = useI18n();
  const w = useManageWords();
  const { refuse } = useManage();
  const notYours = isNotYours(props.error);
  useEffect(() => {
    if (notYours) {
      refuse(props.error);
    }
  }, [notYours, props.error, refuse]);
  if (notYours) {
    return null;
  }
  const retryable =
    props.error.status === 0 || props.error.status >= 500 || props.error.status === 429;
  return (
    <Callout
      tone="danger"
      title={w.failed}
      action={
        retryable && props.onRetry !== undefined ? (
          <Button size="sm" onClick={props.onRetry}>
            {t.common.retry}
          </Button>
        ) : undefined
      }
    >
      {sentenceOf(w, t, props.error)}
    </Callout>
  );
}

/** A secret on the page: shown once, in the answer that made it, until the box is closed. */
export interface ShownSecret {
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly secret: string;
}

/**
 * What a section keeps of a secret: the one in the box, or none. Closing the box forgets it, and
 * a new one takes its place; nothing else of the page holds it, so it is gone with the box.
 */
export type SecretAction =
  | { readonly type: "shown"; readonly shown: ShownSecret }
  | { readonly type: "closed" };

export function secretReducer(
  _state: ShownSecret | undefined,
  action: SecretAction,
): ShownSecret | undefined {
  return action.type === "shown" ? action.shown : undefined;
}

/**
 * The box a one-time password or a token is shown in: the warning that it is shown only now,
 * the secret with a way to copy it, what to do with it, and the way to close the box. The focus
 * moves to it, so that whoever cannot see it is told it is there.
 */
export function SecretBox(props: {
  readonly shown: ShownSecret;
  readonly onDone: () => void;
  readonly children?: ReactNode;
}) {
  const w = useManageWords();
  const heading = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return (
    <section ref={box} className={styles.secret} aria-labelledby={heading} tabIndex={-1}>
      <h3 id={heading} className={styles.subheading}>
        {props.shown.title}
      </h3>
      <Callout tone="warning">{props.shown.body}</Callout>
      <CodeBlock code={props.shown.secret} label={props.shown.label} copy />
      {props.children}
      <div className={styles.actions}>
        <Button size="sm" variant="primary" onClick={props.onDone}>
          {w.done}
        </Button>
      </div>
    </section>
  );
}

/**
 * The question before something that cannot be taken back, or that readers notice: a modal
 * dialog that says what follows, with the way back first. Escape closes it, as the button does,
 * and the focus goes back to what opened it.
 */
export function Confirm(props: {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly working: boolean;
  readonly failure?: ApiError | undefined;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const w = useManageWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const body = useId();
  useEffect(() => {
    const opener = document.activeElement;
    if (dialog.current !== null && !dialog.current.open) {
      dialog.current.showModal();
    }
    return () => {
      // Back to what opened it; where that is gone, a row that was removed say, to the section.
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      } else {
        document.getElementById(SECTION_HEADING)?.focus();
      }
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={title}
      aria-describedby={body}
      onClose={props.onClose}
    >
      <div className={styles.dialogCard}>
        <h2 id={title} className={styles.dialogTitle}>
          {props.title}
        </h2>
        <p id={body} className={styles.dialogBody}>
          {props.body}
        </p>
        {props.failure !== undefined && <Failure error={props.failure} />}
        <div className={styles.dialogActions}>
          <Button size="sm" disabled={props.working} onClick={() => dialog.current?.close()}>
            {w.cancel}
          </Button>
          <Button
            size="sm"
            className={styles.danger}
            disabled={props.working}
            onClick={props.onConfirm}
          >
            {props.confirm}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/** The id of the heading of the section shown, where the focus goes when nothing else is left. */
export const SECTION_HEADING = "manage-section";

/** How many packs of the directory the pages list: the most the route gives. */
export const PACKS_LISTED = 500;

/** The packs of the directory, read once for the sections that list or choose from them. */
export function useDirectoryPacks() {
  const { user } = useManage();
  return useResource<RestDirectoryPacks>(resourceKeys.manage(user.login, "packs"), (signal) =>
    manageApi.directoryPacks(PACKS_LISTED, signal),
  );
}

/** What a grant or a token may reach, as the directory's packs offer it: every pack, an owner's, one. */
export interface Reach {
  readonly address: string;
  readonly label: string;
}

/** The reaches the directory's packs offer, in the order a list shows them. */
export function reachesOf(w: ManageMessages, addresses: readonly string[]): readonly Reach[] {
  const packs = addresses
    .map((address) => address.split("/"))
    .filter((parts) => parts.length === 4)
    .map(([, , owner = "", name = ""]) => ({ owner, name }));
  const owners = [...new Set(packs.map((pack) => pack.owner))].sort();
  return [
    { address: "/local", label: w.reach.all },
    ...owners.map((owner) => ({ address: `/local/${owner}`, label: w.reach.owner(owner) })),
    ...packs
      .sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`))
      .map((pack) => ({
        address: `/local/${pack.owner}/${pack.name}`,
        label: w.reach.pack(pack.owner, pack.name),
      })),
  ];
}

/** What an address of the directory reaches, in words. */
export function reachText(w: ManageMessages, address: string): string {
  const [empty, host, owner, name, ...rest] = address.split("/");
  if (empty !== "" || host !== "local" || rest.length > 0) {
    return address;
  }
  if (owner === undefined) {
    return w.reach.all;
  }
  return name === undefined ? w.reach.owner(owner) : w.reach.pack(owner, name);
}

/** A commit as people recognize one: its first characters. */
export const shortCommit = (commit: string): string => commit.slice(0, 7);

/** The address of a pack without its leading slash, as a command takes it. */
export const commandAddress = (address: Address | string): string =>
  (typeof address === "string"
    ? address
    : `/${address.host}/${address.owner}/${address.repo}`
  ).replace(/^\//, "");

/** A table that becomes a card per row on a narrow screen, each cell under its label. */
export function Table(props: {
  readonly head: readonly string[];
  /** Columns whose heading only a screen reader needs, the actions say. */
  readonly quietHeads?: readonly number[];
  readonly children: ReactNode;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {props.head.map((label, index) => (
              <th key={label} scope="col">
                {props.quietHeads?.includes(index) === true ? (
                  <span className="visually-hidden">{label}</span>
                ) : (
                  label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{props.children}</tbody>
      </table>
    </div>
  );
}
