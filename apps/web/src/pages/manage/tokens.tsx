import {
  REPO_TOKEN_DEFAULT_DAYS,
  REPO_TOKEN_LIFETIMES_DAYS,
  type RestNewPackToken,
  type RestPackToken,
} from "@skillcdn/core";
import { type FormEvent, useId, useReducer, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { resourceKeys } from "../../api/keys.js";
import { useResource } from "../../api/use-resource.js";
import { CodeBlock } from "../../components/code-block.js";
import { tokenSetup } from "../../components/connect-clients.js";
import { Badge, Button, EmptyState, Skeleton } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import styles from "./manage.module.css";
import {
  Confirm,
  commandAddress,
  Failure,
  failureOf,
  isAbsent,
  reachesOf,
  reachText,
  SecretBox,
  secretReducer,
  Table,
  useDirectoryPacks,
  useManage,
  useManageWords,
} from "./shared.js";

// Tokens (ADR-0175): the tokens of the directory's packs, which let an agent read or publish
// without anyone signing in. A token is shown once, with the lines an agent is given; ended
// after a question that names it.

/** The value of the reach list that asks for an address typed by hand. */
const TYPED = "typed";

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

/** Who made a token, in words: the operator, or an administrator by their email. */
function madeByOf(
  w: ManageMessages,
  token: RestPackToken,
  emails: ReadonlyMap<string, string>,
): string {
  if (token.madeBy === null) {
    return w.tokens.madeBy.operator;
  }
  return emails.get(token.madeBy) ?? w.tokens.madeBy.unknown;
}

export function Tokens() {
  const { t } = useI18n();
  const w = useManageWords();
  const k = w.tokens;
  const { user, origin } = useManage();
  const tokens = useResource(resourceKeys.manage(user.login, "pack-tokens"), (signal) =>
    manageApi.packTokens(signal),
  );
  const accounts = useResource(resourceKeys.manage(user.login, "accounts"), (signal) =>
    manageApi.accounts(signal),
  );
  const packs = useDirectoryPacks();
  const [secret, show] = useReducer(secretReducer, undefined);
  const [made, setMade] = useState<Pick<RestPackToken, "address" | "may">>();
  const [ending, setEnding] = useState<RestPackToken>();
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const [said, setSaid] = useState("");

  const emails = new Map(
    accounts.state === "ready"
      ? accounts.value.items.map((account) => [account.id, account.email] as const)
      : [],
  );
  const reaches = reachesOf(
    w,
    packs.state === "ready" ? packs.value.items.map((pack) => pack.address) : [],
  );

  const onMade = (answer: RestNewPackToken) => {
    setSaid(k.said.made);
    setMade({ address: answer.item.address, may: answer.item.may });
    show({
      type: "shown",
      shown: { title: k.made.title, body: k.made.body, label: k.made.token, secret: answer.token },
    });
    tokens.reload();
  };

  if (tokens.state === "error" && isAbsent(tokens.error)) {
    return (
      <>
        <p className={styles.lead}>{k.lead}</p>
        <EmptyState title={k.unavailable.title}>{k.unavailable.body}</EmptyState>
      </>
    );
  }

  const lines =
    secret !== undefined && made !== undefined
      ? agentLines(origin, secret.secret, made)
      : undefined;

  return (
    <>
      <p className={styles.lead}>{k.lead}</p>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {failure !== undefined && ending === undefined && <Failure error={failure} />}

      {secret !== undefined && (
        <SecretBox
          shown={secret}
          onDone={() => {
            show({ type: "closed" });
            setMade(undefined);
          }}
        >
          {lines !== undefined && (
            <>
              <h4 className={styles.legend}>{k.made.give}</h4>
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
      )}

      <MakeToken
        reaches={reaches}
        working={working}
        onMake={(request) => {
          if (working) {
            return;
          }
          setWorking(true);
          setFailure(undefined);
          setSaid("");
          manageApi.makePackToken(request).then(
            (answer) => {
              setWorking(false);
              onMade(answer);
            },
            (error: unknown) => {
              setWorking(false);
              setFailure(failureOf(error));
            },
          );
        }}
      />

      <h3 className={styles.subheading}>{k.list}</h3>
      {tokens.state === "loading" && <Skeleton lines={3} label={t.common.loading} />}
      {tokens.state === "error" && <Failure error={tokens.error} onRetry={tokens.reload} />}
      {tokens.state === "ready" &&
        (tokens.value.items.length === 0 ? (
          <EmptyState title={k.none.title}>{k.none.body}</EmptyState>
        ) : (
          <Table
            head={[
              k.table.label,
              k.table.reach,
              k.table.may,
              k.table.madeBy,
              k.table.made,
              k.table.lastUsed,
              k.table.ends,
              k.table.actions,
            ]}
            quietHeads={[7]}
          >
            {tokens.value.items.map((token) => (
              <tr key={token.id}>
                <td data-label={k.table.label}>
                  <strong>{token.label}</strong>
                </td>
                <td data-label={k.table.reach}>{reachText(w, token.address)}</td>
                <td data-label={k.table.may}>
                  <Badge tone={token.may === "publish" ? "warning" : "neutral"}>
                    {k.form.mays[token.may]}
                  </Badge>
                </td>
                <td data-label={k.table.madeBy}>{madeByOf(w, token, emails)}</td>
                <td data-label={k.table.made}>{w.day(token.createdAt)}</td>
                <td data-label={k.table.lastUsed}>
                  {token.lastUsedAt === null ? k.neverUsed : w.dayTime(token.lastUsedAt)}
                </td>
                <td data-label={k.table.ends}>
                  {token.expiresAt === null ? k.noEnd : w.day(token.expiresAt)}
                </td>
                <td data-label={k.table.actions}>
                  <Button
                    size="sm"
                    aria-label={k.end.label(token.label)}
                    disabled={working}
                    onClick={() => {
                      setFailure(undefined);
                      setEnding(token);
                    }}
                  >
                    {k.end.action}
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        ))}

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
                tokens.reload();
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

function MakeToken(props: {
  readonly reaches: readonly { readonly address: string; readonly label: string }[];
  readonly working: boolean;
  readonly onMake: (request: {
    readonly address: string;
    readonly label: string;
    readonly may: "read" | "publish";
    readonly expiresInDays: number | null;
  }) => void;
}) {
  const w = useManageWords();
  const f = w.tokens.form;
  const id = useId();
  const [label, setLabel] = useState("");
  const [chosen, setReach] = useState<string>();
  // The narrowest reach offered, one pack, until another is chosen.
  const reach =
    chosen ??
    props.reaches.find((choice) => choice.address.split("/").length === 4)?.address ??
    props.reaches[0]?.address ??
    TYPED;
  const [typed, setTyped] = useState("");
  const [may, setMay] = useState<"read" | "publish">("read");
  const [days, setDays] = useState<number | null>(REPO_TOKEN_DEFAULT_DAYS);
  const address = reach === TYPED ? typed.trim() : reach;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (label.trim() === "" || address === "" || props.working) {
      return;
    }
    props.onMake({ address, label: label.trim(), may, expiresInDays: days });
    setLabel("");
  };

  return (
    <form className={styles.form} onSubmit={submit} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className={styles.subheading}>
        {f.title}
      </h3>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor={`${id}-label`}>{f.label}</label>
          <input
            id={`${id}-label`}
            className={styles.control}
            type="text"
            autoComplete="off"
            placeholder={f.labelPlaceholder}
            aria-describedby={`${id}-label-hint`}
            value={label}
            disabled={props.working}
            onChange={(event) => setLabel(event.target.value)}
          />
          <p id={`${id}-label-hint`} className={styles.hint}>
            {f.labelHint}
          </p>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-reach`}>{f.reach}</label>
          <select
            id={`${id}-reach`}
            className={styles.control}
            value={reach}
            aria-describedby={`${id}-reach-hint`}
            disabled={props.working}
            onChange={(event) => setReach(event.target.value)}
          >
            {props.reaches.map((choice) => (
              <option key={choice.address} value={choice.address}>
                {choice.label}
              </option>
            ))}
            <option value={TYPED}>{f.typed}</option>
          </select>
          <p id={`${id}-reach-hint`} className={styles.hint}>
            {f.reachHint}
          </p>
        </div>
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
              disabled={props.working}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        )}
        <div className={styles.field}>
          <label htmlFor={`${id}-ends`}>{f.ends}</label>
          <select
            id={`${id}-ends`}
            className={styles.control}
            value={days ?? "never"}
            disabled={props.working}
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
                disabled={props.working}
                onChange={() => setMay(option)}
              />
              <span>{f.mays[option]}</span>
              <small>{f.mayHints[option]}</small>
            </label>
          ))}
        </div>
      </fieldset>
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          disabled={props.working || label.trim() === "" || address === ""}
        >
          {props.working ? f.submitting : f.submit}
        </Button>
      </div>
    </form>
  );
}
