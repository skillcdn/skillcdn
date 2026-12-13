import type {
  Address,
  RestDirectoryPack,
  RestDirectoryPacks,
  RestDirectoryPacksQuery,
  RestLocalAccount,
  RestLocalAccounts,
  RestLocalAccountsQuery,
  RestPackOwner,
  RestPackOwners,
  RestPackToken,
  RestPackTokens,
  RestPackTokensQuery,
  RestUser,
} from "@skillcdn/core";
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useMorePages } from "../../api/use-more-pages.js";
import { useResource } from "../../api/use-resource.js";
import { CodeBlock } from "../../components/code-block.js";
import { ErrorCallout } from "../../components/error-callout.js";
import { Button, Callout, cx, SearchIcon } from "../../components/ui.js";
import { dayHeading, dayKey, useNow } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import type { Language } from "../../i18n/languages.js";
import type { Messages } from "../../i18n/messages/en.js";
import { type ManageMessages, manageEn } from "../../i18n/messages/manage-en.js";
import { manageKo } from "../../i18n/messages/manage-ko.js";
import account from "../account.module.css";
import { CloseIcon } from "./icons.js";
import styles from "./manage.module.css";

// What the sections of the administrators' pages share (ADR-0175): their words, who is signed
// in, how an answer that says the area is not theirs turns it into nothing, how the server's
// refusals are said, the box a secret is shown in once, the dialogs, and the rows every list is
// made of, which are the rows of the account pages' sessions.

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
 * What the server refused or could not do. A refusal these pages know is said in their words;
 * one every page knows, too many requests or no server at all, in the callout every page says it
 * in; anything else in the server's sentence. An answer that says the area is not the person's
 * says nothing here: the area becomes the page of nothing instead.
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
  const known =
    props.error.code in t.errors.codes ||
    props.error.code === "network" ||
    props.error.status === 0;
  if (w.errors[props.error.code] === undefined && known) {
    return <ErrorCallout error={props.error} onRetry={props.onRetry} />;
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
 * What a dialog keeps of a secret: the one in the box, or none. Closing the box forgets it, and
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
 * the secret with a way to copy it, what to do with it, and the way to close it. The focus
 * moves to it, so that whoever cannot see it is told it is there.
 */
export function SecretBox(props: {
  readonly shown: ShownSecret;
  readonly onDone: (event: MouseEvent<HTMLButtonElement>) => void;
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
      <h3 id={heading} className={account.subheading}>
        {props.shown.title}
      </h3>
      <Callout tone="warning">{props.shown.body}</Callout>
      <CodeBlock code={props.shown.secret} label={props.shown.label} copy />
      {props.children}
      <div className={styles.dialogActions}>
        <Button variant="primary" onClick={props.onDone}>
          {w.done}
        </Button>
      </div>
    </section>
  );
}

/** The mark of the control a dialog's focus starts on, spread onto it as `{...first}`. */
const FIRST = "data-dialog-first";
export const first = { [FIRST]: "" } as const;

/**
 * A modal dialog over the page: its title with the way to close it beside, what it says, and
 * what is done in it. The browser keeps the focus inside while it is open; Escape closes it,
 * unless it `holds` something that would be lost, and the focus goes back to what opened it,
 * or, where that is gone, to the section's heading.
 */
export function Dialog(props: {
  readonly title: string;
  /** What stands before the title: a person's letter, say. */
  readonly before?: ReactNode;
  /** A line under the title: whose it is, or what it is about. */
  readonly subtitle?: ReactNode;
  /** What it says, which describes the dialog to a screen reader. */
  readonly lead?: ReactNode;
  readonly size?: "narrow" | "wide";
  /** While true, Escape does not close it: what is on it would not be shown again. */
  readonly holds?: boolean;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}) {
  const w = useManageWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const lead = useId();
  useEffect(() => {
    const opener = document.activeElement;
    if (dialog.current !== null && !dialog.current.open) {
      dialog.current.showModal();
      // The browser puts the focus on the first control, the close button; a dialog that marks
      // where its work starts (a form's first field, a question's way back) takes it there.
      dialog.current.querySelector<HTMLElement>(`[${FIRST}]`)?.focus();
    }
    return () => {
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
      className={cx(styles.dialog, props.size === "wide" && styles.dialogWide)}
      aria-labelledby={title}
      aria-describedby={props.lead === undefined ? undefined : lead}
      // A dialog opened over this one says its own cancel and close, which React passes up the
      // tree of components: only this dialog's own close this one.
      onCancel={(event) => {
        if (event.target === event.currentTarget && props.holds === true) {
          event.preventDefault();
        }
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) {
          props.onClose();
        }
      }}
    >
      <div className={styles.dialogCard}>
        <div className={styles.dialogHead}>
          {props.before}
          <div className={styles.dialogTitles}>
            <h2 id={title} className={styles.dialogTitle}>
              {props.title}
            </h2>
            {props.subtitle !== undefined && (
              <p className={styles.dialogSubtitle}>{props.subtitle}</p>
            )}
          </div>
          <button
            type="button"
            className={styles.dialogClose}
            aria-label={w.close}
            onClick={() => dialog.current?.close()}
          >
            <CloseIcon />
          </button>
        </div>
        {props.lead !== undefined && (
          <p id={lead} className={styles.dialogBody}>
            {props.lead}
          </p>
        )}
        {props.children}
      </div>
    </dialog>
  );
}

/**
 * The question before something that cannot be taken back, or that readers notice: what
 * follows, with the way back first and the way on in the colour of what cannot be undone.
 */
export function Confirm(props: {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly working: boolean;
  readonly failure?: ApiError | undefined;
  /** Whether the way on is a danger to someone, or only a change they will notice. */
  readonly tone?: "danger" | "change";
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const w = useManageWords();
  return (
    <Dialog title={props.title} lead={props.body} size="narrow" onClose={props.onClose}>
      {props.failure !== undefined && <Failure error={props.failure} />}
      <div className={styles.dialogActions}>
        <Button
          {...first}
          disabled={props.working}
          onClick={(event) => event.currentTarget.closest("dialog")?.close()}
        >
          {w.cancel}
        </Button>
        <Button
          variant={props.tone === "change" ? "primary" : "secondary"}
          className={props.tone === "change" ? undefined : styles.danger}
          disabled={props.working}
          onClick={props.onConfirm}
        >
          {props.confirm}
        </Button>
      </div>
    </Dialog>
  );
}

/** The id of the heading of the section shown, where the focus goes when nothing else is left. */
export const SECTION_HEADING = "manage-section";

/** A page of a list the server pages (ADR-0183): its rows, where the next starts, how many in all. */
export interface PageOf<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly total: number;
}

/** A list read from the server a page at a time, with the rows read so far. */
export interface PagedList<T, P extends PageOf<T>> {
  readonly state: "loading" | "error" | "ready";
  readonly error: ApiError | undefined;
  /** The answer of the first page, for what it says beside the rows. */
  readonly page: P | undefined;
  /** The rows read so far, as the changes made since have left them. */
  readonly items: readonly T[];
  /** How many rows the list holds, less those removed since. */
  readonly total: number;
  /** The button that reads the next page and says how many rows are left, or nothing. */
  readonly more: ReactNode;
  /** Reads the list again from its first page. */
  readonly reload: () => void;
  /** Changes the rows read, a row replaced or removed, without reading them again. */
  readonly edit: (change: (items: readonly T[]) => readonly T[]) => void;
}

/**
 * A list the server pages: the first page as a resource of `key`, the pages after it read by
 * the button under it, which says how many rows are left, as a list given whole says it. Where
 * `key` changes (another search, another filter) it is another list, read from its first page.
 */
export function usePagedList<T, P extends PageOf<T>>(
  key: string,
  read: (cursor: string | undefined, signal: AbortSignal) => Promise<P>,
): PagedList<T, P> {
  const { t } = useI18n();
  const first = useResource<P>(key, (signal) => read(undefined, signal));
  const more = useMorePages<P>((cursor, signal) => read(cursor, signal));
  const [changes, setChanges] = useState<{
    readonly key: string;
    readonly list: readonly ((items: readonly T[]) => readonly T[])[];
  }>({ key, list: [] });
  const { reset } = more;
  // The pages after the first are those of the key they were read under, until they are let go.
  const [readUnder, setReadUnder] = useState(key);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another key is another list
  useEffect(() => {
    reset();
    setReadUnder(key);
  }, [key]);
  const after = readUnder === key ? more.pages : [];
  const pages = first.state === "ready" ? [first.value, ...after] : [];
  const loaded = pages.flatMap((page) => page.items);
  const items = (changes.key === key ? changes.list : []).reduce(
    (rows, change) => change(rows),
    loaded as readonly T[],
  );
  const cursor = pages.at(-1)?.nextCursor ?? null;
  const total = first.state === "ready" ? first.value.total - (loaded.length - items.length) : 0;
  const left = Math.max(1, total - items.length);
  return {
    state: first.state,
    error: first.state === "error" ? first.error : undefined,
    page: first.state === "ready" ? first.value : undefined,
    items,
    total,
    more:
      cursor === null ? null : (
        <>
          {more.error !== undefined && <Failure error={more.error} />}
          <div className={styles.more}>
            <Button disabled={more.loading} onClick={() => more.loadMore(cursor)}>
              {more.loading ? t.common.loading : t.common.showMore(left)}
            </Button>
          </div>
        </>
      ),
    reload: () => {
      reset();
      setChanges({ key, list: [] });
      first.reload();
    },
    edit: (change) =>
      setChanges((current) => ({
        key,
        list: [...(current.key === key ? current.list : []), change],
      })),
  };
}

/** How long a search waits after the last key before it asks the server. */
export const SEARCH_DELAY_MS = 250;

/** A value once it has stopped changing for a moment: what a search asks the server for. */
export function useSettled<T>(value: T, ms = SEARCH_DELAY_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The key of a list under a question: the list's own word alone where nothing is asked. */
const listKey = (what: string, question: object): string => {
  const asked = Object.fromEntries(
    Object.entries(question).filter(([, value]) => value !== undefined && value !== ""),
  );
  return Object.keys(asked).length === 0 ? what : `${what} ${JSON.stringify(asked)}`;
};

/** The accounts of the installation, a page at a time, as a question narrows them. */
export function useAccounts(question: RestLocalAccountsQuery = {}) {
  const { user } = useManage();
  return usePagedList<RestLocalAccount, RestLocalAccounts>(
    resourceKeys.manage(user.login, listKey("accounts", question)),
    (cursor, signal) => manageApi.accounts({ ...question, cursor }, signal),
  );
}

/** The tokens of the directory's packs, where the server makes them, a page at a time. */
export function usePackTokens(question: RestPackTokensQuery = {}) {
  const { user } = useManage();
  return usePagedList<RestPackToken, RestPackTokens>(
    resourceKeys.manage(user.login, listKey("pack-tokens", question)),
    (cursor, signal) => manageApi.packTokens({ ...question, cursor }, signal),
  );
}

/** The packs of the directory, a page at a time, by owner and then by name. */
export function useDirectoryPacks(question: RestDirectoryPacksQuery = {}) {
  const { user } = useManage();
  return usePagedList<RestDirectoryPack, RestDirectoryPacks>(
    resourceKeys.manage(user.login, listKey("packs", question)),
    (cursor, signal) => manageApi.directoryPacks({ ...question, cursor }, signal),
  );
}

/** The owners of the directory's packs, a page at a time, for who reads each owner's packs. */
export function usePackOwners() {
  const { user } = useManage();
  return usePagedList<RestPackOwner, RestPackOwners>(
    resourceKeys.manage(user.login, "pack-owners"),
    (cursor, signal) => manageApi.packOwners({ cursor }, signal),
  );
}

/** One pack of the directory, as the list has it: a page of it alone. */
export function useDirectoryPack(address: string) {
  const { user } = useManage();
  return useResource<RestDirectoryPacks>(
    resourceKeys.manage(user.login, listKey("packs", { address })),
    (signal) => manageApi.directoryPacks({ address }, signal),
  );
}

/**
 * What a grant or a token may be given to reach, as the person looks for it: every pack, and
 * the owners and packs of the first page of the directory's packs that hold the search, which
 * the server finds. `searchable` says whether a search is worth offering: the directory holds
 * more packs than a page, or a search is under way.
 */
export function usePackReaches(search: string) {
  const w = useManageWords();
  const query = useSettled(search.trim());
  const packs = useDirectoryPacks({ query });
  // Once worth offering, the search stays, so that it does not leave while a page is read.
  const wide = useRef(false);
  if (packs.state === "ready" && query === "" && packs.total > packs.items.length) {
    wide.current = true;
  }
  return {
    reaches: reachesOf(
      w,
      packs.items.map((pack) => pack.address),
    ),
    searchable: wide.current || query !== "" || search.trim() !== "",
  };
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

/** A pack of the directory as these pages name it: its owner and name, without the host. */
export const packName = (address: string): string => address.replace(/^\/local\//, "");

/** The first letter of a name, which stands for a person who has no picture. */
export const initialOf = (name: string): string => Array.from(name)[0]?.toUpperCase() ?? "?";

/**
 * One row of a list, as the account pages draw a session: a drawing in a tile, a title line
 * with what marks it, a line of text and a quiet line or two under it, and what is done to it at
 * the end. The tile is lit where the row is the person's own, in the colour of what needs a
 * look, or quieter where the row is of something set aside.
 */
export function Row(props: {
  readonly icon: ReactNode;
  readonly tone?: "current" | "warning" | "danger" | "success" | "quiet" | undefined;
  /** What the drawing stands for, where the words of the row do not say it. */
  readonly iconLabel?: string;
  readonly title: ReactNode;
  /** A line in the text's own colour under the title: an email, what a token reaches. */
  readonly text?: ReactNode;
  readonly lines?: readonly ReactNode[];
  readonly action?: ReactNode;
}) {
  return (
    <li className={account.session}>
      <span
        className={cx(
          account.sessionIcon,
          props.tone === "current" && account.sessionIconCurrent,
          props.tone === "warning" && styles.tileWarning,
          props.tone === "danger" && styles.tileDanger,
          props.tone === "success" && styles.tileSuccess,
          props.tone === "quiet" && styles.tileQuiet,
        )}
        title={props.iconLabel}
      >
        {props.icon}
        {props.iconLabel !== undefined && (
          <span className="visually-hidden">{props.iconLabel}</span>
        )}
      </span>
      <div className={account.sessionFacts}>
        <div className={account.rowHead}>{props.title}</div>
        {props.text !== undefined && <div className={styles.rowText}>{props.text}</div>}
        {props.lines
          ?.filter((line) => line !== null && line !== undefined)
          .map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a row stand in a fixed order
            <div key={index} className={cx(account.rowMeta, styles.metaLine)}>
              {line}
            </div>
          ))}
      </div>
      {props.action !== undefined && <div className={account.sessionEnd}>{props.action}</div>}
    </li>
  );
}

/** The rows of a list, between hairlines. */
export function Rows(props: { readonly label?: string; readonly children: ReactNode }) {
  return (
    <ul className={account.sessions} aria-label={props.label}>
      {props.children}
    </ul>
  );
}

/** What happened on one day of a list newest first: the day, and its items in their order. */
export interface Day<T> {
  readonly key: string;
  readonly date: Date;
  readonly items: readonly T[];
}

/** Items newest first, gathered under the day each happened on, in the reader's time zone. */
export function groupByDay<T extends { readonly createdAt: string }>(
  items: readonly T[],
): readonly Day<T>[] {
  const days: { key: string; date: Date; items: T[] }[] = [];
  for (const item of items) {
    const date = new Date(item.createdAt);
    const key = dayKey(date);
    const last = days.at(-1);
    if (last?.key === key) {
      last.items.push(item);
    } else {
      days.push({ key, date, items: [item] });
    }
  }
  return days;
}

/** A list newest first under a heading for each day: today, yesterday, and the dates before. */
export function DayGroups<T extends { readonly id: string; readonly createdAt: string }>(props: {
  readonly items: readonly T[];
  readonly row: (item: T) => ReactNode;
}) {
  const { t, language } = useI18n();
  const now = useNow();
  const id = useId();
  return (
    <div className={styles.days}>
      {groupByDay(props.items).map((day) => (
        <section key={day.key} className={styles.day} aria-labelledby={`${id}-${day.key}`}>
          <h3 id={`${id}-${day.key}`} className={styles.dayHeading}>
            {dayHeading(t, language, day.date, now)}
          </h3>
          <Rows>{day.items.map((item) => props.row(item))}</Rows>
        </section>
      ))}
    </div>
  );
}

/** A state as a dot in its colour and a word: enabled, disabled, waiting. */
export function Status(props: {
  readonly tone: "success" | "danger" | "warning" | "quiet";
  readonly children: ReactNode;
}) {
  return (
    <span className={styles.status}>
      <span className={cx(styles.dot, styles[`dot-${props.tone}`])} aria-hidden="true" />
      {props.children}
    </span>
  );
}

/** A section's lead, with the one thing the section is for beside it, as the sessions have it. */
export function Lead(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  if (props.action === undefined) {
    return <p className={account.lead}>{props.children}</p>;
  }
  return (
    <div className={account.sessionsHead}>
      <p className={account.lead}>{props.children}</p>
      {props.action}
    </div>
  );
}

/**
 * The search for a pack to give, where the directory holds more than a page of them: the server
 * finds the packs as the person types. Enter does not send the form it stands in.
 */
export function ReachSearch(props: {
  readonly value: string;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const w = useManageWords();
  return (
    <div className={styles.search}>
      <SearchIcon />
      <input
        type="search"
        className={styles.control}
        aria-label={w.reach.search}
        placeholder={w.reach.search}
        autoComplete="off"
        spellCheck={false}
        value={props.value}
        disabled={props.disabled}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  );
}
