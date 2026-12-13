import {
  ACCOUNT_ROLES,
  type AccountRole,
  type RestLocalAccount,
  type RestLocalAccounts,
} from "@skillcdn/core";
import { type FormEvent, useEffect, useId, useReducer, useRef, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useResource } from "../../api/use-resource.js";
import { Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import { Link } from "../../navigation.js";
import { accountHref } from "../../router.js";
import styles from "./manage.module.css";
import {
  Confirm,
  Failure,
  failureOf,
  type Reach,
  reachesOf,
  reachText,
  SecretBox,
  secretReducer,
  Table,
  useDirectoryPacks,
  useManage,
  useManageWords,
} from "./shared.js";

// People (ADR-0175): the accounts of the installation, made, changed, given what they read,
// given a new one-time password, disabled and enabled. What would leave no enabled
// administrator is shown disabled, with the reason, from the list the server gave.

/** The button a person is changed from, which the focus goes back to once that is done. */
const changeButtonId = (id: string): string => `manage-change-${id}`;

/** What a person is called on these pages: their name, else their email. */
const whoOf = (account: RestLocalAccount): string => account.name ?? account.email;

/** The enabled administrator no one else could stand in for, where there is exactly one. */
export function lastAdministratorOf(accounts: RestLocalAccounts): string | undefined {
  const enabled = accounts.items.filter(
    (account) => account.role === "admin" && account.disabledAt === null,
  );
  return enabled.length === 1 ? enabled[0]?.id : undefined;
}

/** What an account reads, in words. */
export function readsOf(w: ManageMessages, account: RestLocalAccount): string {
  if (account.role === "admin") {
    return w.people.reads.admin;
  }
  return account.grants.length === 0
    ? w.people.reads.none
    : account.grants.map((grant) => reachText(w, grant.address)).join(", ");
}

/** A question asked before an account is given a new password or disabled. */
type Asked = { readonly kind: "reset" | "disable"; readonly account: RestLocalAccount };

export function People() {
  const { t } = useI18n();
  const w = useManageWords();
  const p = w.people;
  const { user } = useManage();
  const accounts = useResource(resourceKeys.manage(user.login, "accounts"), (signal) =>
    manageApi.accounts(signal),
  );
  const packs = useDirectoryPacks();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [asked, setAsked] = useState<Asked>();
  const [secret, show] = useReducer(secretReducer, undefined);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [said, setSaid] = useState("");

  const reaches =
    packs.state === "ready"
      ? reachesOf(
          w,
          packs.value.items.map((pack) => pack.address),
        )
      : reachesOf(w, []);

  /** Runs one change; once it is done, says so and reads the list again. */
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    if (working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    setSaid("");
    work().then(
      (value) => {
        setWorking(false);
        done(value);
        accounts.reload();
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };

  const listed = accounts.state === "ready" ? accounts.value : undefined;
  const last = listed === undefined ? undefined : lastAdministratorOf(listed);
  const edited = listed?.items.find((account) => account.id === editing);

  const closeEditor = () => {
    const id = editing;
    setEditing(undefined);
    if (id !== undefined) {
      document.getElementById(changeButtonId(id))?.focus();
    }
  };

  return (
    <>
      <p className={styles.lead}>{p.lead}</p>
      {/* Said to whoever cannot see the list change, too. */}
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {failure !== undefined && asked === undefined && <Failure error={failure} />}

      {secret !== undefined && <SecretBox shown={secret} onDone={() => show({ type: "closed" })} />}

      {adding ? (
        <AddPerson
          reaches={reaches}
          working={working}
          onCancel={() => setAdding(false)}
          onAdd={(request) =>
            run(
              () => manageApi.makeAccount(request),
              (made) => {
                setAdding(false);
                setSaid(p.said.made(made.item.email));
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
            )
          }
        />
      ) : (
        <div className={styles.actions}>
          <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
            {p.add}
          </Button>
        </div>
      )}

      {accounts.state === "loading" && <Skeleton lines={4} label={t.common.loading} />}
      {accounts.state === "error" && <Failure error={accounts.error} onRetry={accounts.reload} />}
      {listed !== undefined &&
        (listed.items.length === 0 ? (
          <EmptyState title={p.none.title}>{p.none.body}</EmptyState>
        ) : (
          <Table
            head={[p.table.person, p.table.role, p.table.state, p.table.reads, p.table.actions]}
            quietHeads={[4]}
          >
            {listed.items.map((account) => {
              const who = whoOf(account);
              const yours = account.email === user.login;
              const isLast = account.id === last;
              const reason = `last-admin-${account.id}`;
              return (
                <tr key={account.id}>
                  <td data-label={p.table.person}>
                    <div className={styles.cellLines}>
                      <strong>
                        {account.name ?? <span className={styles.muted}>{p.noName}</span>}
                        {yours && (
                          <>
                            {" "}
                            <Badge tone="point">{p.you}</Badge>
                          </>
                        )}
                      </strong>
                      <span className={styles.mono}>{account.email}</span>
                    </div>
                  </td>
                  <td data-label={p.table.role}>
                    <Badge tone={account.role === "admin" ? "point" : "neutral"}>
                      {p.form.roles[account.role]}
                    </Badge>
                  </td>
                  <td data-label={p.table.state}>
                    <div className={styles.cellLines}>
                      <Badge tone={account.disabledAt === null ? "success" : "danger"}>
                        {account.disabledAt === null ? p.state.enabled : p.state.disabled}
                      </Badge>
                      {account.passwordMustChange && (
                        <span className={styles.muted}>{p.state.waiting}</span>
                      )}
                    </div>
                  </td>
                  <td data-label={p.table.reads}>{readsOf(w, account)}</td>
                  <td data-label={p.table.actions}>
                    <div className={styles.cellLines}>
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          id={changeButtonId(account.id)}
                          aria-label={p.change.label(who)}
                          aria-expanded={editing === account.id}
                          disabled={working}
                          onClick={() =>
                            setEditing(editing === account.id ? undefined : account.id)
                          }
                        >
                          {p.change.action}
                        </Button>
                        {!yours && (
                          <Button
                            size="sm"
                            aria-label={p.reset.label(who)}
                            disabled={working || account.disabledAt !== null}
                            onClick={() => {
                              setFailure(undefined);
                              setAsked({ kind: "reset", account });
                            }}
                          >
                            {p.reset.action}
                          </Button>
                        )}
                        {account.disabledAt === null ? (
                          <Button
                            size="sm"
                            aria-label={p.disable.label(who)}
                            aria-describedby={isLast ? reason : undefined}
                            disabled={working || isLast}
                            onClick={() => {
                              setFailure(undefined);
                              setAsked({ kind: "disable", account });
                            }}
                          >
                            {p.disable.action}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            aria-label={p.enable.label(who)}
                            disabled={working}
                            onClick={() =>
                              run(
                                () => manageApi.enableAccount(account.id),
                                () => setSaid(p.said.enabled(who)),
                              )
                            }
                          >
                            {p.enable.action}
                          </Button>
                        )}
                      </div>
                      {isLast && (
                        <p id={reason} className={styles.note}>
                          {p.lastAdmin}
                        </p>
                      )}
                      {yours && (
                        <p className={styles.note}>
                          {p.self} <Link href={accountHref("overview")}>{t.auth.account}</Link>
                        </p>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        ))}

      {edited !== undefined && (
        <ChangePerson
          key={edited.id}
          account={edited}
          isLast={edited.id === last}
          reaches={reaches}
          working={working}
          onClose={closeEditor}
          onChange={(work) => run(work, () => setSaid(p.said.saved(whoOf(edited))))}
        />
      )}

      {asked !== undefined && (
        <Confirm
          title={
            asked.kind === "reset"
              ? p.reset.title(whoOf(asked.account))
              : p.disable.title(whoOf(asked.account))
          }
          body={asked.kind === "reset" ? p.reset.body : p.disable.body}
          confirm={asked.kind === "reset" ? p.reset.confirm : p.disable.confirm}
          working={working}
          failure={failure}
          onClose={() => {
            setAsked(undefined);
            setFailure(undefined);
          }}
          onConfirm={() => {
            const who = whoOf(asked.account);
            if (asked.kind === "reset") {
              run(
                () => manageApi.resetAccountPassword(asked.account.id),
                (reset) => {
                  setAsked(undefined);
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
              );
            } else {
              run(
                () => manageApi.disableAccount(asked.account.id),
                () => {
                  setAsked(undefined);
                  setSaid(p.said.disabled(who));
                },
              );
            }
          }}
        />
      )}
    </>
  );
}

/** The packs to choose for a member: a box per reach the directory offers, and one typed. */
function ReachChoices(props: {
  readonly reaches: readonly Reach[];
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
  return (
    <fieldset className={styles.fieldset} aria-describedby={hint}>
      <legend className={styles.legend}>{props.legend}</legend>
      <p id={hint} className={styles.hint}>
        {w.people.form.readsHint}
      </p>
      <div className={styles.choices}>
        {props.reaches.map((reach) => (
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

/** The addresses a choice of reaches and a typed one give, each once. */
const grantsOf = (chosen: readonly string[], typed: string): readonly string[] => [
  ...new Set([...chosen, ...(typed.trim() === "" ? [] : [typed.trim()])]),
];

function AddPerson(props: {
  readonly reaches: readonly Reach[];
  readonly working: boolean;
  readonly onCancel: () => void;
  readonly onAdd: (request: {
    readonly email: string;
    readonly name?: string;
    readonly role: AccountRole;
    readonly grants?: readonly { readonly address: string }[];
  }) => void;
}) {
  const w = useManageWords();
  const f = w.people.form;
  const id = useId();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<AccountRole>("member");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [typed, setTyped] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim() === "" || props.working) {
      return;
    }
    props.onAdd({
      email: email.trim(),
      ...(name.trim() === "" ? {} : { name: name.trim() }),
      role,
      ...(role === "member"
        ? { grants: grantsOf(chosen, typed).map((address) => ({ address })) }
        : {}),
    });
  };

  return (
    <form className={styles.form} onSubmit={submit} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} ref={heading} tabIndex={-1} className={styles.subheading}>
        {f.title}
      </h3>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor={`${id}-email`}>{f.email}</label>
          <input
            id={`${id}-email`}
            className={styles.control}
            type="email"
            required
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-email-hint`}
            value={email}
            disabled={props.working}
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
            disabled={props.working}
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
                disabled={props.working}
                onChange={() => setRole(option)}
              />
              <span>{f.roles[option]}</span>
              <small>{f.roleHints[option]}</small>
            </label>
          ))}
        </div>
      </fieldset>
      {role === "member" ? (
        <ReachChoices
          legend={f.reads}
          reaches={props.reaches}
          chosen={chosen}
          typed={typed}
          disabled={props.working}
          onChosen={setChosen}
          onTyped={setTyped}
        />
      ) : (
        <p className={styles.hint}>{f.adminReadsAll}</p>
      )}
      <div className={styles.actions}>
        <Button type="submit" variant="primary" disabled={props.working || email.trim() === ""}>
          {props.working ? f.submitting : f.submit}
        </Button>
        <Button disabled={props.working} onClick={props.onCancel}>
          {w.cancel}
        </Button>
      </div>
    </form>
  );
}

/**
 * One person, being changed: their name, their role, and the packs they read. Each part is sent
 * by itself, so that a refusal names the one change it refused.
 */
function ChangePerson(props: {
  readonly account: RestLocalAccount;
  readonly isLast: boolean;
  readonly reaches: readonly Reach[];
  readonly working: boolean;
  readonly onClose: () => void;
  readonly onChange: (work: () => Promise<unknown>) => void;
}) {
  const w = useManageWords();
  const c = w.people.change;
  const { account } = props;
  const id = useId();
  const [name, setName] = useState(account.name ?? "");
  const [role, setRole] = useState<AccountRole>(account.role);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);

  const held = new Set(account.grants.map((grant) => grant.address));
  const offered = props.reaches.filter((reach) => !held.has(reach.address));
  const given = grantsOf(chosen, typed).filter((address) => !held.has(address));

  return (
    <section
      ref={box}
      className={styles.editor}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          props.onClose();
        }
      }}
    >
      <div className={styles.editorHead}>
        <h3 id={`${id}-title`} className={styles.subheading}>
          {c.title(whoOf(account))}
        </h3>
        <Button size="sm" variant="ghost" onClick={props.onClose}>
          {c.close}
        </Button>
      </div>

      <form
        className={styles.part}
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          props.onChange(() =>
            manageApi.changeAccount(account.id, { name: trimmed === "" ? null : trimmed }),
          );
        }}
      >
        <div className={styles.field}>
          <label htmlFor={`${id}-name`}>{c.name}</label>
          <input
            id={`${id}-name`}
            className={styles.control}
            type="text"
            autoComplete="off"
            aria-describedby={`${id}-name-hint`}
            value={name}
            disabled={props.working}
            onChange={(event) => setName(event.target.value)}
          />
          <p id={`${id}-name-hint`} className={styles.hint}>
            {c.nameHint}
          </p>
        </div>
        <div className={styles.actions}>
          <Button
            type="submit"
            size="sm"
            disabled={props.working || name.trim() === (account.name ?? "")}
          >
            {c.saveName}
          </Button>
        </div>
      </form>

      <form
        className={styles.part}
        onSubmit={(event) => {
          event.preventDefault();
          props.onChange(() => manageApi.changeAccount(account.id, { role }));
        }}
      >
        <div className={styles.field}>
          <label htmlFor={`${id}-role`}>{c.role}</label>
          <select
            id={`${id}-role`}
            className={styles.control}
            value={role}
            disabled={props.working || props.isLast}
            aria-describedby={props.isLast ? `${id}-last` : undefined}
            onChange={(event) => setRole(event.target.value as AccountRole)}
          >
            {ACCOUNT_ROLES.map((option) => (
              <option key={option} value={option}>
                {w.people.form.roles[option]}
              </option>
            ))}
          </select>
          {props.isLast && (
            <p id={`${id}-last`} className={styles.note}>
              {w.people.lastAdmin}
            </p>
          )}
        </div>
        <div className={styles.actions}>
          <Button
            type="submit"
            size="sm"
            disabled={props.working || props.isLast || role === account.role}
          >
            {c.saveRole}
          </Button>
        </div>
      </form>

      <div className={styles.part}>
        <h4 className={styles.legend}>{c.reads}</h4>
        {account.role === "admin" && <p className={styles.hint}>{c.readsAdmin}</p>}
        {account.grants.length === 0 ? (
          <p className={styles.hint}>{w.people.reads.none}</p>
        ) : (
          <ul className={styles.grants}>
            {account.grants.map((grant) => {
              const reach = reachText(w, grant.address);
              return (
                <li key={grant.id} className={styles.grant}>
                  <span>{reach}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={props.working}
                    aria-label={c.removeLabel(reach)}
                    onClick={() =>
                      props.onChange(() => manageApi.removeAccountGrant(account.id, grant.id))
                    }
                  >
                    {c.remove}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <form
          className={styles.part}
          onSubmit={(event) => {
            event.preventDefault();
            if (given.length === 0) {
              return;
            }
            props.onChange(async () => {
              for (const address of given) {
                await manageApi.addAccountGrant(account.id, { address });
              }
            });
            setChosen([]);
            setTyped("");
          }}
        >
          <ReachChoices
            legend={c.choose}
            reaches={offered}
            chosen={chosen}
            typed={typed}
            disabled={props.working}
            onChosen={setChosen}
            onTyped={setTyped}
          />
          <div className={styles.actions}>
            <Button type="submit" size="sm" disabled={props.working || given.length === 0}>
              {c.give}
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
