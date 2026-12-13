import {
  ACCOUNT_ROLES,
  type AccountRole,
  type RestAccountGrant,
  type RestLocalAccount,
  type RestLocalAccounts,
  type RestLocalAccountsQuery,
} from "@skillcdn/core";
import { type FormEvent, type ReactNode, useId, useReducer, useRef, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { Badge, Button, cx, EmptyState, SearchIcon, Skeleton } from "../../components/ui.js";
import { When } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import { Link } from "../../navigation.js";
import { accountHref } from "../../router.js";
import account from "../account.module.css";
import styles from "./manage.module.css";
import {
  Confirm,
  Dialog,
  Failure,
  failureOf,
  first,
  initialOf,
  Lead,
  type Reach,
  ReachSearch,
  Row,
  Rows,
  reachText,
  SecretBox,
  Status,
  secretReducer,
  useAccounts,
  useManage,
  useManageWords,
  usePackReaches,
  useSettled,
} from "./shared.js";

// People (ADR-0175): the accounts of the installation as rows, the way the account pages list
// sessions, each with one way in: "Manage" opens the person in a dialog, where they are renamed,
// given another role, given packs to read or to publish, given a new one-time password, disabled
// and enabled. What would leave no enabled administrator is disabled there, with the reason
// beside it. A search and a choice of who to show come once the list is long enough to need them,
// and the server answers them, a page at a time (ADR-0183).

/** What a person is called on these pages: their name, else their email. */
const whoOf = (person: RestLocalAccount): string => person.name ?? person.email;

/** From how many people on the list can be searched and narrowed. */
export const PEOPLE_FILTERED_FROM = 6;

/** How many grants a row names before it says how many more there are. */
const CHIPS_SHOWN = 3;

/** Who the list shows: everyone, administrators, members, or those disabled. */
export const PEOPLE_FILTERS = ["all", "admin", "member", "disabled"] as const;
export type PeopleFilter = (typeof PEOPLE_FILTERS)[number];

/** What a search and a choice of who to show ask the server for. */
export function questionOf(search: string, filter: PeopleFilter): RestLocalAccountsQuery {
  const query = search.trim() === "" ? {} : { query: search.trim() };
  switch (filter) {
    case "all":
      return query;
    case "disabled":
      return { ...query, disabled: true };
    default:
      return { ...query, role: filter, disabled: false };
  }
}

/** What is asked to know the last enabled administrator: whether there is more than one. */
export const ENABLED_ADMINISTRATORS: RestLocalAccountsQuery = {
  role: "admin",
  disabled: false,
  limit: 2,
};

/**
 * The enabled administrator no one else could stand in for, where there is exactly one: from
 * the answer to {@link ENABLED_ADMINISTRATORS}.
 */
export function lastAdministratorOf(admins: RestLocalAccounts | undefined): string | undefined {
  return admins?.total === 1 ? admins.items[0]?.id : undefined;
}

/** What an account reaches, in words. */
export function readsOf(w: ManageMessages, person: RestLocalAccount): string {
  if (person.role === "admin") {
    return w.people.reads.admin;
  }
  return person.grants.length === 0
    ? w.people.reads.none
    : person.grants.map((grant) => reachText(w, grant.address)).join(", ");
}

/** The first letter of a person in a tile: theirs lit, one disabled quieter. */
function Initial(props: { readonly person: RestLocalAccount; readonly yours: boolean }) {
  return (
    <span
      className={cx(
        account.sessionIcon,
        styles.initial,
        props.yours && account.sessionIconCurrent,
        props.person.disabledAt !== null && styles.tileQuiet,
      )}
      aria-hidden="true"
    >
      {initialOf(whoOf(props.person))}
    </span>
  );
}

/** A person's state, as a dot and a word. */
function PersonState(props: { readonly person: RestLocalAccount }) {
  const p = useManageWords().people;
  if (props.person.disabledAt !== null) {
    return <Status tone="danger">{p.state.disabled}</Status>;
  }
  return props.person.passwordMustChange ? (
    <Status tone="warning">{p.state.waiting}</Status>
  ) : (
    <Status tone="success">{p.state.enabled}</Status>
  );
}

/** One grant as a chip: what it reaches, and a mark where it lets them publish. */
function GrantChip(props: { readonly grant: Pick<RestAccountGrant, "address" | "may"> }) {
  const w = useManageWords();
  return (
    <span className={styles.chip}>
      <span className={styles.chipText}>{reachText(w, props.grant.address)}</span>
      {props.grant.may === "publish" && (
        <span className={styles.chipMark}>{w.people.publishes}</span>
      )}
    </span>
  );
}

/** What a person reaches, as chips: a few, then how many more; every pack for an administrator. */
function GrantChips(props: { readonly person: RestLocalAccount }) {
  const w = useManageWords();
  const { person } = props;
  if (person.role === "admin") {
    return <span className={styles.chip}>{w.people.reads.admin}</span>;
  }
  if (person.grants.length === 0) {
    return <span>{w.people.reads.none}</span>;
  }
  const rest = person.grants.length - CHIPS_SHOWN;
  return (
    <span className={styles.chips}>
      {person.grants.slice(0, CHIPS_SHOWN).map((grant) => (
        <GrantChip key={grant.id} grant={grant} />
      ))}
      {rest > 0 && <span className={styles.chipMore}>{w.andMore(rest)}</span>}
    </span>
  );
}

export function People() {
  const { t } = useI18n();
  const w = useManageWords();
  const p = w.people;
  const { user } = useManage();
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [managed, setManaged] = useState<RestLocalAccount>();
  const [said, setSaid] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PeopleFilter>("all");
  // Another search or filter is another list, read again from its first page.
  const question = questionOf(useSettled(search), filter);
  const filtered = Object.keys(question).length > 0;
  const accounts = useAccounts(question);
  const admins = useAccounts(ENABLED_ADMINISTRATORS);
  const last = lastAdministratorOf(admins.page);
  // Once the list is long enough to search, the search stays, while a search is read too.
  const wide = useRef(false);
  if (accounts.state === "ready" && !filtered && accounts.total >= PEOPLE_FILTERED_FROM) {
    wide.current = true;
  }
  const searchable = wide.current || filtered || search !== "";

  /**
   * Says what was done. A person changed is changed in place; under a search or a filter, which
   * the change may take them out of, and for anything else, the list is read again.
   */
  const changed = (sentence: string, person?: RestLocalAccount) => {
    setSaid(sentence);
    admins.reload();
    if (person !== undefined) {
      setManaged((current) => (current?.id === person.id ? person : current));
    }
    if (person === undefined || filtered) {
      accounts.reload();
      return;
    }
    accounts.edit((items) => items.map((item) => (item.id === person.id ? person : item)));
  };

  return (
    <>
      <Lead
        action={
          <Button variant="primary" onClick={() => setAdding(true)}>
            {p.add}
          </Button>
        }
      >
        {p.lead}
      </Lead>
      {/* Said to whoever cannot see the list change, too. */}
      <p className="visually-hidden" role="status">
        {said}
      </p>

      {searchable && (
        <div className={styles.toolbar}>
          <div className={styles.search}>
            <SearchIcon />
            <input
              type="search"
              className={styles.control}
              aria-label={p.search}
              placeholder={p.search}
              autoComplete="off"
              spellCheck={false}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <fieldset className={styles.filterChips}>
            <legend className="visually-hidden">{p.filters.label}</legend>
            {PEOPLE_FILTERS.map((option) => (
              <label key={option} className={styles.filterChip}>
                <input
                  type="radio"
                  name={`${id}-filter`}
                  value={option}
                  checked={filter === option}
                  onChange={() => setFilter(option)}
                />
                <span>{p.filters[option]}</span>
              </label>
            ))}
          </fieldset>
          <p className="visually-hidden" role="status">
            {accounts.state === "ready" ? p.shown(accounts.total) : ""}
          </p>
        </div>
      )}

      {accounts.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {accounts.error !== undefined && <Failure error={accounts.error} onRetry={accounts.reload} />}
      {accounts.state === "ready" &&
        (accounts.items.length === 0 && !filtered ? (
          <EmptyState
            title={p.none.title}
            action={
              <Button variant="primary" onClick={() => setAdding(true)}>
                {p.add}
              </Button>
            }
          >
            {p.none.body}
          </EmptyState>
        ) : accounts.items.length === 0 ? (
          <EmptyState
            title={p.noMatch.title}
            action={
              <Button
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
              >
                {p.noMatch.action}
              </Button>
            }
          >
            {p.noMatch.body}
          </EmptyState>
        ) : (
          <>
            <Rows label={p.list}>
              {accounts.items.map((person) => {
                const who = whoOf(person);
                const yours = person.email === user.login;
                return (
                  <PersonRow
                    key={person.id}
                    person={person}
                    yours={yours}
                    action={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={p.manageLabel(who)}
                        onClick={() => setManaged(person)}
                      >
                        {p.manage}
                      </Button>
                    }
                  />
                );
              })}
            </Rows>
            {accounts.more}
          </>
        ))}

      {adding && <AddPerson onAdded={changed} onClose={() => setAdding(false)} />}
      {managed !== undefined && (
        <PersonPanel
          key={managed.id}
          person={managed}
          yours={managed.email === user.login}
          isLast={managed.id === last}
          onChanged={changed}
          onClose={() => setManaged(undefined)}
        />
      )}
    </>
  );
}

/** One person as a row: their letter, name and marks, email, state and what they reach. */
function PersonRow(props: {
  readonly person: RestLocalAccount;
  readonly yours: boolean;
  readonly action: ReactNode;
}) {
  const w = useManageWords();
  const p = w.people;
  const { person } = props;
  return (
    <Row
      icon={<span className={styles.letter}>{initialOf(whoOf(person))}</span>}
      tone={props.yours ? "current" : person.disabledAt !== null ? "quiet" : undefined}
      title={
        <>
          {person.name === null ? (
            <span className={styles.noName}>{p.noName}</span>
          ) : (
            <strong className={styles.clip}>{person.name}</strong>
          )}
          {props.yours && <Badge tone="success">{p.you}</Badge>}
          <Badge tone={person.role === "admin" ? "point" : "neutral"}>
            {p.form.roles[person.role]}
          </Badge>
        </>
      }
      text={<span className={styles.clip}>{person.email}</span>}
      lines={[
        <>
          <PersonState person={person} />
          <GrantChips person={person} />
        </>,
      ]}
      action={props.action}
    />
  );
}

/**
 * The packs to choose for a member: a box per reach the directory offers, those chosen kept
 * while a search offers others, a search where the directory holds more packs than a page, and
 * an address typed.
 */
function ReachChoices(props: {
  readonly reaches: readonly Reach[];
  readonly searchable: boolean;
  readonly search: string;
  readonly onSearch: (search: string) => void;
  readonly chosen: readonly string[];
  readonly typed: string;
  readonly disabled: boolean;
  readonly onChosen: (chosen: readonly string[]) => void;
  readonly onTyped: (typed: string) => void;
  readonly legend: string;
}) {
  const w = useManageWords();
  const hint = useId();
  const typedId = useId();
  const offered = new Set(props.reaches.map((reach) => reach.address));
  const shown = [
    ...props.chosen
      .filter((address) => !offered.has(address))
      .map((address) => ({ address, label: reachText(w, address) })),
    ...props.reaches,
  ];
  return (
    <fieldset className={styles.fieldset} aria-describedby={hint}>
      <legend className={styles.legend}>{props.legend}</legend>
      <p id={hint} className={styles.hint}>
        {w.people.form.readsHint}
      </p>
      {props.searchable && (
        <ReachSearch value={props.search} disabled={props.disabled} onChange={props.onSearch} />
      )}
      {shown.length > 0 && (
        <div className={styles.choices}>
          {shown.map((reach) => (
            <label key={reach.address} className={styles.option}>
              <input
                type="checkbox"
                checked={props.chosen.includes(reach.address)}
                disabled={props.disabled}
                onChange={(event) =>
                  props.onChosen(
                    event.target.checked
                      ? [...props.chosen, reach.address]
                      : props.chosen.filter((address) => address !== reach.address),
                  )
                }
              />
              <span>{reach.label}</span>
            </label>
          ))}
        </div>
      )}
      <div className={styles.field}>
        <label htmlFor={typedId}>{w.people.form.typed}</label>
        <input
          id={typedId}
          className={styles.control}
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={w.tokens.form.typedPlaceholder}
          value={props.typed}
          disabled={props.disabled}
          onChange={(event) => props.onTyped(event.target.value)}
        />
      </div>
    </fieldset>
  );
}

/** Whether what is given lets them read, or publish too. */
function MayChoice(props: {
  readonly may: "read" | "publish";
  readonly disabled: boolean;
  readonly onMay: (may: "read" | "publish") => void;
}) {
  const f = useManageWords().people.form;
  const name = useId();
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.legend}>{f.may}</legend>
      <div className={styles.options}>
        {(["read", "publish"] as const).map((option) => (
          <label key={option} className={styles.option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={props.may === option}
              disabled={props.disabled}
              onChange={() => props.onMay(option)}
            />
            <span>{f.mays[option]}</span>
            <small>{f.mayHints[option]}</small>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The addresses a choice of reaches and a typed one give, each once. */
const grantsOf = (chosen: readonly string[], typed: string): readonly string[] => [
  ...new Set([...chosen, ...(typed.trim() === "" ? [] : [typed.trim()])]),
];

/**
 * Adding a person, in a dialog: their email, name and role, and for a member the packs they
 * reach and whether they may publish them. Once made, the dialog shows the one-time password
 * instead, and holds on to it until it is closed.
 */
function AddPerson(props: {
  readonly onAdded: (said: string) => void;
  readonly onClose: () => void;
}) {
  const w = useManageWords();
  const p = w.people;
  const f = p.form;
  const id = useId();
  const [find, setFind] = useState("");
  const { reaches, searchable } = usePackReaches(find);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<AccountRole>("member");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [typed, setTyped] = useState("");
  const [may, setMay] = useState<"read" | "publish">("read");
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [secret, show] = useReducer(secretReducer, undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim() === "" || working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    manageApi
      .makeAccount({
        email: email.trim(),
        ...(name.trim() === "" ? {} : { name: name.trim() }),
        role,
        ...(role === "member"
          ? { grants: grantsOf(chosen, typed).map((address) => ({ address, may })) }
          : {}),
      })
      .then(
        (made) => {
          setWorking(false);
          props.onAdded(p.said.made(made.item.email));
          show({
            type: "shown",
            shown: {
              title: p.made.title(made.item.email),
              body: p.made.body,
              label: p.made.password,
              secret: made.password,
            },
          });
        },
        (error: unknown) => {
          setWorking(false);
          setFailure(failureOf(error));
        },
      );
  };

  return (
    <Dialog
      title={f.title}
      lead={secret === undefined ? f.lead : undefined}
      size="wide"
      holds={secret !== undefined}
      onClose={props.onClose}
    >
      {secret !== undefined ? (
        <SecretBox
          shown={secret}
          onDone={(event) => {
            show({ type: "closed" });
            event.currentTarget.closest("dialog")?.close();
          }}
        />
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor={`${id}-email`}>{f.email}</label>
              <input
                {...first}
                id={`${id}-email`}
                className={styles.control}
                type="email"
                required
                autoComplete="off"
                spellCheck={false}
                aria-describedby={`${id}-email-hint`}
                value={email}
                disabled={working}
                onChange={(event) => setEmail(event.target.value)}
              />
              <p id={`${id}-email-hint`} className={styles.hint}>
                {f.emailHint}
              </p>
            </div>
            <div className={styles.field}>
              <label htmlFor={`${id}-name`}>{f.name}</label>
              <input
                id={`${id}-name`}
                className={styles.control}
                type="text"
                autoComplete="off"
                aria-describedby={`${id}-name-hint`}
                value={name}
                disabled={working}
                onChange={(event) => setName(event.target.value)}
              />
              <p id={`${id}-name-hint`} className={styles.hint}>
                {f.nameHint}
              </p>
            </div>
          </div>
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>{f.role}</legend>
            <div className={styles.options}>
              {ACCOUNT_ROLES.map((option) => (
                <label key={option} className={styles.option}>
                  <input
                    type="radio"
                    name={`${id}-role`}
                    value={option}
                    checked={role === option}
                    disabled={working}
                    onChange={() => setRole(option)}
                  />
                  <span>{f.roles[option]}</span>
                  <small>{f.roleHints[option]}</small>
                </label>
              ))}
            </div>
          </fieldset>
          {role === "member" ? (
            <>
              <ReachChoices
                legend={f.reads}
                reaches={reaches}
                searchable={searchable}
                search={find}
                onSearch={setFind}
                chosen={chosen}
                typed={typed}
                disabled={working}
                onChosen={setChosen}
                onTyped={setTyped}
              />
              <MayChoice may={may} disabled={working} onMay={setMay} />
            </>
          ) : (
            <p className={styles.hint}>{f.adminReadsAll}</p>
          )}
          {failure !== undefined && <Failure error={failure} />}
          <div className={styles.dialogActions}>
            <Button
              disabled={working}
              onClick={(event) => event.currentTarget.closest("dialog")?.close()}
            >
              {w.cancel}
            </Button>
            <Button type="submit" variant="primary" disabled={working || email.trim() === ""}>
              {working ? f.submitting : f.submit}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** A question asked before an account is given a new password or disabled. */
type Asked = "reset" | "disable";

/**
 * One person, managed in a dialog: their name, their role, the packs they reach and whether they
 * may publish them, and their password and access. Each part is sent by itself, so that a
 * refusal names the one change it refused. A control that would leave no enabled administrator
 * is disabled, with the reason beside it.
 */
export function PersonPanel(props: {
  readonly person: RestLocalAccount;
  readonly yours: boolean;
  readonly isLast: boolean;
  /** Says what was done, with the person as the server answered them where it did. */
  readonly onChanged: (said: string, person?: RestLocalAccount) => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const w = useManageWords();
  const p = w.people;
  const c = p.panel;
  const { person } = props;
  const who = whoOf(person);
  const id = useId();
  const lastRole = `last-admin-role-${person.id}`;
  const lastAccess = `last-admin-access-${person.id}`;
  const [name, setName] = useState(person.name ?? "");
  const [role, setRole] = useState<AccountRole>(person.role);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [typed, setTyped] = useState("");
  const [may, setMay] = useState<"read" | "publish">("read");
  const [asked, setAsked] = useState<Asked>();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [secret, show] = useReducer(secretReducer, undefined);
  const [find, setFind] = useState("");
  const { reaches, searchable } = usePackReaches(find);

  const held = new Set(person.grants.map((grant) => grant.address));
  const offered = reaches.filter((reach) => !held.has(reach.address));
  const given = grantsOf(chosen, typed).filter((address) => !held.has(address));

  /** Runs one change; once it is done, says so and has the list read again. */
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    if (working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    work().then(
      (value) => {
        setWorking(false);
        done(value);
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };
  const saved = (answer: { readonly item: RestLocalAccount }) =>
    props.onChanged(p.said.saved(who), answer.item);

  return (
    <Dialog
      title={person.name ?? person.email}
      before={<Initial person={person} yours={props.yours} />}
      subtitle={
        <>
          {person.name !== null && <span className={styles.clip}>{person.email}</span>}
          <When iso={person.createdAt} show="day" say={c.added} />
        </>
      }
      size="wide"
      holds={secret !== undefined}
      onClose={props.onClose}
    >
      {secret !== undefined && <SecretBox shown={secret} onDone={() => show({ type: "closed" })} />}
      {failure !== undefined && asked === undefined && <Failure error={failure} />}

      <section className={styles.part} aria-labelledby={`${id}-name-title`}>
        <h3 id={`${id}-name-title`} className={styles.partTitle}>
          {c.name}
        </h3>
        <form
          className={styles.inline}
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = name.trim();
            run(
              () => manageApi.changeAccount(person.id, { name: trimmed === "" ? null : trimmed }),
              saved,
            );
          }}
        >
          <input
            id={`${id}-name`}
            className={styles.control}
            type="text"
            autoComplete="off"
            aria-labelledby={`${id}-name-title`}
            aria-describedby={`${id}-name-hint`}
            value={name}
            disabled={working}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={working || name.trim() === (person.name ?? "")}>
            {c.saveName}
          </Button>
        </form>
        <p id={`${id}-name-hint`} className={styles.hint}>
          {c.nameHint}
        </p>
      </section>

      <section className={styles.part} aria-labelledby={`${id}-role-title`}>
        <h3 id={`${id}-role-title`} className={styles.partTitle}>
          {c.role}
        </h3>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            run(() => manageApi.changeAccount(person.id, { role }), saved);
          }}
        >
          <fieldset
            className={styles.fieldset}
            aria-labelledby={`${id}-role-title`}
            aria-describedby={props.isLast ? lastRole : undefined}
            disabled={working || props.isLast}
          >
            <div className={styles.options}>
              {ACCOUNT_ROLES.map((option) => (
                <label key={option} className={styles.option}>
                  <input
                    type="radio"
                    name={`${id}-role`}
                    value={option}
                    checked={role === option}
                    onChange={() => setRole(option)}
                  />
                  <span>{p.form.roles[option]}</span>
                  <small>{p.form.roleHints[option]}</small>
                </label>
              ))}
            </div>
          </fieldset>
          {props.isLast && (
            <p id={lastRole} className={styles.note}>
              {c.lastAdmin}
            </p>
          )}
          <div className={styles.partActions}>
            <Button
              type="submit"
              disabled={working || props.isLast || role === person.role}
              aria-describedby={props.isLast ? lastRole : undefined}
            >
              {c.saveRole}
            </Button>
          </div>
        </form>
      </section>

      <section className={styles.part} aria-labelledby={`${id}-grants-title`}>
        <h3 id={`${id}-grants-title`} className={styles.partTitle}>
          {c.grants}
        </h3>
        {person.role === "admin" && <p className={styles.hint}>{c.grantsAdmin}</p>}
        {person.grants.length === 0 ? (
          <p className={styles.hint}>{c.noGrants}</p>
        ) : (
          <ul className={styles.grants}>
            {person.grants.map((grant) => {
              const reach = reachText(w, grant.address);
              const other = grant.may === "publish" ? "read" : "publish";
              return (
                <li key={grant.id} className={styles.grant}>
                  <span className={styles.grantReach}>
                    <span className={styles.clip}>{reach}</span>
                    <Badge tone={grant.may === "publish" ? "warning" : "neutral"}>
                      {w.tokens.mays[grant.may]}
                    </Badge>
                  </span>
                  <span className={styles.grantActions}>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={working}
                      aria-label={
                        other === "publish" ? c.letPublishLabel(reach) : c.readOnlyLabel(reach)
                      }
                      onClick={() =>
                        run(
                          () =>
                            manageApi.addAccountGrant(person.id, {
                              address: grant.address,
                              may: other,
                            }),
                          saved,
                        )
                      }
                    >
                      {other === "publish" ? c.letPublish : c.readOnly}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={working}
                      aria-label={c.removeLabel(reach)}
                      onClick={() =>
                        run(() => manageApi.removeAccountGrant(person.id, grant.id), saved)
                      }
                    >
                      {c.remove}
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <form
          className={styles.give}
          onSubmit={(event) => {
            event.preventDefault();
            if (given.length === 0) {
              return;
            }
            run(
              async () => {
                let answer = { item: person };
                for (const address of given) {
                  answer = await manageApi.addAccountGrant(person.id, { address, may });
                }
                return answer;
              },
              (answer) => {
                setChosen([]);
                setTyped("");
                saved(answer);
              },
            );
          }}
        >
          <ReachChoices
            legend={c.giveMore}
            reaches={offered}
            searchable={searchable}
            search={find}
            onSearch={setFind}
            chosen={chosen}
            typed={typed}
            disabled={working}
            onChosen={setChosen}
            onTyped={setTyped}
          />
          <MayChoice may={may} disabled={working} onMay={setMay} />
          <div className={styles.partActions}>
            <Button type="submit" disabled={working || given.length === 0}>
              {c.give}
            </Button>
          </div>
        </form>
      </section>

      <section className={styles.part} aria-labelledby={`${id}-access-title`}>
        <h3 id={`${id}-access-title`} className={styles.partTitle}>
          {c.access}
        </h3>
        {props.yours ? (
          <p className={styles.hint}>
            {c.self} <Link href={accountHref("overview")}>{t.auth.account}</Link>
          </p>
        ) : (
          <div className={styles.access}>
            <p className={styles.accessText}>{c.resetLead}</p>
            <Button
              aria-label={p.reset.label(who)}
              disabled={working || person.disabledAt !== null}
              onClick={() => {
                setFailure(undefined);
                setAsked("reset");
              }}
            >
              {p.reset.action}
            </Button>
          </div>
        )}
        <div className={styles.access}>
          <div className={styles.accessText}>
            <PersonState person={person} />
            {person.disabledAt === null ? <p>{c.disableLead}</p> : <p>{c.enableLead}</p>}
            {props.isLast && (
              <p id={lastAccess} className={styles.note}>
                {c.lastAdmin}
              </p>
            )}
          </div>
          {person.disabledAt === null ? (
            <Button
              className={styles.danger}
              aria-label={p.disable.label(who)}
              aria-describedby={props.isLast ? lastAccess : undefined}
              disabled={working || props.isLast}
              onClick={() => {
                setFailure(undefined);
                setAsked("disable");
              }}
            >
              {p.disable.action}
            </Button>
          ) : (
            <Button
              aria-label={p.enable.label(who)}
              disabled={working}
              onClick={() =>
                run(
                  () => manageApi.enableAccount(person.id),
                  (answer) => props.onChanged(p.said.enabled(who), answer.item),
                )
              }
            >
              {p.enable.action}
            </Button>
          )}
        </div>
      </section>

      {asked !== undefined && (
        <Confirm
          title={asked === "reset" ? p.reset.title(who) : p.disable.title(who)}
          body={asked === "reset" ? p.reset.body : p.disable.body}
          confirm={asked === "reset" ? p.reset.confirm : p.disable.confirm}
          working={working}
          failure={failure}
          onClose={() => {
            setAsked(undefined);
            setFailure(undefined);
          }}
          onConfirm={() =>
            asked === "reset"
              ? run(
                  () => manageApi.resetAccountPassword(person.id),
                  (reset) => {
                    setAsked(undefined);
                    props.onChanged(p.said.saved(who), reset.item);
                    show({
                      type: "shown",
                      shown: {
                        title: p.reset.madeTitle(who),
                        body: p.reset.madeBody,
                        label: p.made.password,
                        secret: reset.password,
                      },
                    });
                  },
                )
              : run(
                  () => manageApi.disableAccount(person.id),
                  (answer) => {
                    setAsked(undefined);
                    props.onChanged(p.said.disabled(who), answer.item);
                  },
                )
          }
        />
      )}
    </Dialog>
  );
}
