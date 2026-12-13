import {
  MANAGE_ENDING_SOON_DAYS,
  REPO_TOKEN_DEFAULT_DAYS,
  REPO_TOKEN_LIFETIMES_DAYS,
  type RestPackToken,
} from "@skillcdn/core";
import { type FormEvent, useId, useReducer, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { AddServerMessage } from "../../components/add-server-message.js";
import { CodeBlock } from "../../components/code-block.js";
import { tokenSetup } from "../../components/connect-clients.js";
import { Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useNow, When } from "../../components/when.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import { KeyIcon } from "./icons.js";
import styles from "./manage.module.css";
import {
  Confirm,
  commandAddress,
  Dialog,
  Failure,
  failureOf,
  first,
  isAbsent,
  Lead,
  ReachSearch,
  Row,
  Rows,
  reachText,
  SecretBox,
  secretReducer,
  useManage,
  useManageWords,
  usePackReaches,
  usePackTokens,
} from "./shared.js";

// Tokens (ADR-0175): the tokens of the directory's packs, which let an agent read or publish
// without anyone signing in, as rows: what each may do, what it reaches, who made it, when it
// was last used and when it ends, the end in the colour of what needs a look once it is near. A
// token is made in a dialog that shows it once, with the lines an agent is given; it is
// disconnected after a question that says what stops.

/** The value of the reach list that asks for an address typed by hand. */
const TYPED = "typed";

/** How near an end is soon: a week, as the server's summary counts it. */
const SOON_MS = MANAGE_ENDING_SOON_DAYS * 24 * 60 * 60 * 1000;

/** Whether a token has ended, ends within a week, or neither, at a moment. */
export function endingOf(
  token: Pick<RestPackToken, "expiresAt">,
  now: Date,
): "ended" | "soon" | undefined {
  if (token.expiresAt === null) {
    return undefined;
  }
  const left = new Date(token.expiresAt).getTime() - now.getTime();
  if (left <= 0) {
    return "ended";
  }
  return left <= SOON_MS ? "soon" : undefined;
}

/**
 * The lines an agent is given with a token: the command that publishes, for a token that may,
 * and what an MCP client sends to read. Where the token reaches more than one pack, the line
 * names a pack in words to put the real one in place of.
 */
export function agentLines(
  origin: string,
  token: string,
  item: Pick<RestPackToken, "address" | "may">,
): { readonly publish?: string; readonly read: string; readonly server?: string } {
  const [, , owner, name] = item.address.split("/");
  const pack =
    owner !== undefined && name !== undefined
      ? { folder: `./${name}`, address: commandAddress(item.address) }
      : {
          folder: "./<pack>",
          address: owner === undefined ? "local/<owner>/<name>" : `local/${owner}/<name>`,
        };
  return {
    ...(item.may === "publish"
      ? {
          publish: `SKILLCDN_URL=${origin} SKILLCDN_TOKEN=${token} skillcdn publish ${pack.folder} ${pack.address} --wait`,
        }
      : {}),
    read: tokenSetup("other", "", "", token),
    ...(owner !== undefined && name !== undefined ? { server: `${origin}${item.address}` } : {}),
  };
}

/** Who made a token, in words: the operator, or an account by its name and email. */
export function makerOf(w: ManageMessages, token: RestPackToken): string {
  if (token.madeBy === null) {
    return w.tokens.operator;
  }
  if (token.maker === null) {
    return w.tokens.unknown;
  }
  return token.maker.name === null
    ? token.maker.email
    : `${token.maker.name} (${token.maker.email})`;
}

export function Tokens() {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.tokens;
  const tokens = usePackTokens();
  const now = useNow();
  const [making, setMaking] = useState(false);
  const [ending, setEnding] = useState<RestPackToken>();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [said, setSaid] = useState("");

  if (tokens.error !== undefined && isAbsent(tokens.error)) {
    return (
      <>
        <Lead>{k.lead}</Lead>
        <EmptyState title={k.unavailable.title}>{k.unavailable.body}</EmptyState>
      </>
    );
  }

  const make = (
    <Button variant="primary" onClick={() => setMaking(true)}>
      {k.make}
    </Button>
  );

  return (
    <>
      <Lead action={make}>{k.lead}</Lead>
      <p className="visually-hidden" role="status">
        {said}
      </p>

      {tokens.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {tokens.error !== undefined && <Failure error={tokens.error} onRetry={tokens.reload} />}
      {tokens.state === "ready" &&
        (tokens.total === 0 ? (
          <EmptyState title={k.none.title} action={make}>
            {k.none.body}
          </EmptyState>
        ) : (
          <>
            <Rows label={k.list}>
              {tokens.items.map((token) => {
                const end = endingOf(token, now);
                return (
                  <Row
                    key={token.id}
                    icon={<KeyIcon />}
                    tone={end === "ended" ? "danger" : end === "soon" ? "warning" : undefined}
                    title={
                      <>
                        <strong className={styles.clip}>{token.label}</strong>
                        <Badge tone={token.may === "publish" ? "warning" : "neutral"}>
                          {k.mays[token.may]}
                        </Badge>
                      </>
                    }
                    text={
                      <span className={token.address.split("/").length === 4 ? styles.mono : ""}>
                        {reachText(w, token.address)}
                      </span>
                    }
                    lines={[
                      <>
                        <span className={styles.clip}>{k.madeBy(makerOf(w, token))}</span>
                        <When iso={token.createdAt} show="day" say={k.madeAt} />
                      </>,
                      <>
                        {token.lastUsedAt === null ? (
                          <span>{k.neverUsed}</span>
                        ) : (
                          <When iso={token.lastUsedAt} say={k.lastUsed} />
                        )}
                        {token.expiresAt === null ? (
                          <span>{k.noEnd}</span>
                        ) : (
                          <When
                            iso={token.expiresAt}
                            show="day"
                            say={end === "ended" ? k.endedAt : k.ends}
                            className={
                              end === "ended"
                                ? styles.textDanger
                                : end === "soon"
                                  ? styles.textWarning
                                  : undefined
                            }
                          />
                        )}
                      </>,
                    ]}
                    action={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={k.end.label(token.label)}
                        disabled={working}
                        onClick={() => {
                          setFailure(undefined);
                          setEnding(token);
                        }}
                      >
                        {k.end.action}
                      </Button>
                    }
                  />
                );
              })}
            </Rows>
            {tokens.more}
          </>
        ))}

      {making && (
        <MakeToken
          onMade={() => {
            setSaid(k.said.made);
            tokens.reload();
          }}
          onClose={() => setMaking(false)}
        />
      )}

      {ending !== undefined && (
        <Confirm
          title={k.end.title(ending.label)}
          body={k.end.body}
          confirm={k.end.confirm}
          working={working}
          failure={failure}
          onClose={() => {
            setEnding(undefined);
            setFailure(undefined);
          }}
          onConfirm={() => {
            setWorking(true);
            setFailure(undefined);
            manageApi.endPackToken(ending.id).then(
              () => {
                setWorking(false);
                setSaid(k.said.ended(ending.label));
                setEnding(undefined);
                // Gone from the rows read, which stay as they are otherwise.
                tokens.edit((items) => items.filter((token) => token.id !== ending.id));
              },
              (error: unknown) => {
                setWorking(false);
                setFailure(failureOf(error));
              },
            );
          }}
        />
      )}
    </>
  );
}

/**
 * Making a token, in a dialog: its label, what it reaches, what it may do and when it ends.
 * Once made, the dialog shows the token and the lines its agent is given instead, and holds on
 * to them until it is closed: nothing else of the page keeps them.
 */
function MakeToken(props: { readonly onMade: () => void; readonly onClose: () => void }) {
  const w = useManageWords();
  const k = w.tokens;
  const f = k.form;
  const { origin } = useManage();
  const id = useId();
  const [label, setLabel] = useState("");
  const [find, setFind] = useState("");
  const { reaches: found, searchable } = usePackReaches(find);
  const [chosen, setReach] = useState<string>();
  // What was chosen stays offered while a search offers other packs.
  const reaches =
    chosen === undefined || chosen === TYPED || found.some((choice) => choice.address === chosen)
      ? found
      : [{ address: chosen, label: reachText(w, chosen) }, ...found];
  // The narrowest reach offered, one pack, until another is chosen.
  const reach =
    chosen ??
    reaches.find((choice) => choice.address.split("/").length === 4)?.address ??
    reaches[0]?.address ??
    TYPED;
  const [typed, setTyped] = useState("");
  const [may, setMay] = useState<"read" | "publish">("read");
  const [days, setDays] = useState<number | null>(REPO_TOKEN_DEFAULT_DAYS);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [secret, show] = useReducer(secretReducer, undefined);
  const [made, setMade] = useState<Pick<RestPackToken, "address" | "may">>();
  const address = reach === TYPED ? typed.trim() : reach;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (label.trim() === "" || address === "" || working) {
      return;
    }
    setWorking(true);
    setFailure(undefined);
    manageApi.makePackToken({ address, label: label.trim(), may, expiresInDays: days }).then(
      (answer) => {
        setWorking(false);
        setMade({ address: answer.item.address, may: answer.item.may });
        show({
          type: "shown",
          shown: {
            title: k.made.title,
            body: k.made.body,
            label: k.made.token,
            secret: answer.token,
          },
        });
        props.onMade();
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };

  const lines =
    secret !== undefined && made !== undefined
      ? agentLines(origin, secret.secret, made)
      : undefined;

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
            setMade(undefined);
            event.currentTarget.closest("dialog")?.close();
          }}
        >
          {lines !== undefined && made !== undefined && (
            <>
              <h4 className={styles.legend}>{k.made.give}</h4>
              <AddServerMessage origin={origin} address={made.address} token={secret.secret} />
              {lines.publish !== undefined && (
                <>
                  <CodeBlock code={lines.publish} label={k.made.publish} copy />
                  {lines.server === undefined && (
                    <p className={styles.hint}>{k.made.publishHint}</p>
                  )}
                </>
              )}
              {lines.server !== undefined && (
                <CodeBlock code={lines.server} label={k.made.server} copy />
              )}
              <CodeBlock code={lines.read} label={k.made.read} copy />
            </>
          )}
        </SecretBox>
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <div className={styles.field}>
            <label htmlFor={`${id}-label`}>{f.label}</label>
            <input
              {...first}
              id={`${id}-label`}
              className={styles.control}
              type="text"
              autoComplete="off"
              placeholder={f.labelPlaceholder}
              aria-describedby={`${id}-label-hint`}
              value={label}
              disabled={working}
              onChange={(event) => setLabel(event.target.value)}
            />
            <p id={`${id}-label-hint`} className={styles.hint}>
              {f.labelHint}
            </p>
          </div>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor={`${id}-reach`}>{f.reach}</label>
              <select
                id={`${id}-reach`}
                className={styles.control}
                value={reach}
                aria-describedby={`${id}-reach-hint`}
                disabled={working}
                onChange={(event) => setReach(event.target.value)}
              >
                {reaches.map((choice) => (
                  <option key={choice.address} value={choice.address}>
                    {choice.label}
                  </option>
                ))}
                <option value={TYPED}>{f.typed}</option>
              </select>
              {/* Under the reach it narrows, and not under the lifetime beside it. */}
              {searchable && <ReachSearch value={find} disabled={working} onChange={setFind} />}
            </div>
            <div className={styles.field}>
              <label htmlFor={`${id}-ends`}>{f.ends}</label>
              <select
                id={`${id}-ends`}
                className={styles.control}
                value={days ?? "never"}
                disabled={working}
                onChange={(event) =>
                  setDays(event.target.value === "never" ? null : Number(event.target.value))
                }
              >
                {REPO_TOKEN_LIFETIMES_DAYS.map((lifetime) => (
                  <option key={lifetime} value={lifetime}>
                    {f.lifetime(lifetime)}
                  </option>
                ))}
                <option value="never">{f.never}</option>
              </select>
            </div>
          </div>
          <p id={`${id}-reach-hint`} className={styles.hint}>
            {f.reachHint}
          </p>
          {reach === TYPED && (
            <div className={styles.field}>
              <label htmlFor={`${id}-typed`}>{f.typedLabel}</label>
              <input
                id={`${id}-typed`}
                className={styles.control}
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder={f.typedPlaceholder}
                value={typed}
                disabled={working}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
          )}
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>{f.may}</legend>
            <div className={styles.options}>
              {(["read", "publish"] as const).map((option) => (
                <label key={option} className={styles.option}>
                  <input
                    type="radio"
                    name={`${id}-may`}
                    value={option}
                    checked={may === option}
                    disabled={working}
                    onChange={() => setMay(option)}
                  />
                  <span>{f.mays[option]}</span>
                  <small>{f.mayHints[option]}</small>
                </label>
              ))}
            </div>
          </fieldset>
          {failure !== undefined && <Failure error={failure} />}
          <div className={styles.dialogActions}>
            <Button
              disabled={working}
              onClick={(event) => event.currentTarget.closest("dialog")?.close()}
            >
              {w.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={working || label.trim() === "" || address === ""}
            >
              {working ? f.submitting : f.submit}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
