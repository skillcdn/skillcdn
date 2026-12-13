import { ACCOUNT_PASSWORD_MAX_LENGTH, ACCOUNT_PASSWORD_MIN_LENGTH } from "@skillcdn/core";
import { type FormEvent, useEffect, useId, useState } from "react";
import { ApiError, api } from "../api/client.js";
import { useSession } from "../auth/session.js";
import { useI18n } from "../i18n/index.js";
import type { Messages } from "../i18n/messages/en.js";
import { hostOf } from "../site.js";
import styles from "./local-sign-in.module.css";
import { Button, Callout, cx } from "./ui.js";
import ui from "./ui.module.css";

// Signing in where the installation keeps accounts of its own (ADR-0171): an email and a
// password in a real form, so that a password manager fills it and offers to keep what is
// chosen. Nobody registers and nothing is mailed: whoever forgot a password asks an
// administrator, and the form says so. A first sign-in, with the password an administrator
// handed over, leads to choosing a password of one's own before anything else, in the same place.

/** The longest email an account is kept under, as the server bounds it. */
const EMAIL_MAX_LENGTH = 254;

/** What stood in the way of a sign-in or a new password, as the person is told it. */
export type PasswordProblem =
  | {
      readonly kind:
        | "refused"
        | "expired"
        | "wrong"
        | "disabled"
        | "busy"
        | "failed"
        | "length"
        | "email"
        | "unchanged"
        | "mismatch";
    }
  | { readonly kind: "limited"; readonly minutes: number };

/**
 * The problem a failed request stands for. A password that is not the one asked for is
 * `refused` at a sign-in, `expired` when it was the password handed over, and `wrong` when it
 * was a signed-in person's current one.
 */
export function problemOf(
  error: unknown,
  refused: "refused" | "expired" | "wrong",
): PasswordProblem {
  if (!(error instanceof ApiError)) {
    return { kind: "failed" };
  }
  switch (error.code) {
    case "sign_in.refused":
      return { kind: refused };
    case "request.limited":
      return { kind: "limited", minutes: Math.ceil((error.retryAfterSeconds ?? 60) / 60) };
    case "account.disabled":
      return { kind: "disabled" };
    case "sign_in.busy":
      return { kind: "busy" };
    case "password.length":
      return { kind: "length" };
    case "password.is_email":
      return { kind: "email" };
    case "password.unchanged":
      return { kind: "unchanged" };
    default:
      return { kind: "failed" };
  }
}

/** The sentence a problem is told in. */
export function problemText(t: Messages, problem: PasswordProblem): string {
  const signIn = t.auth.local.problems;
  const chosen = t.auth.password.problems;
  switch (problem.kind) {
    case "limited":
      return signIn.limited(problem.minutes);
    case "wrong":
      return t.account.password.wrong;
    case "length":
      return chosen.length(ACCOUNT_PASSWORD_MIN_LENGTH, ACCOUNT_PASSWORD_MAX_LENGTH);
    case "email":
    case "unchanged":
    case "mismatch":
      return chosen[problem.kind];
    default:
      return signIn[problem.kind];
  }
}

/** One field of a password, labelled, with what a password manager is to make of it. */
export function PasswordField(props: {
  readonly label: string;
  /** `current-password` for one that is typed, `new-password` for one that is chosen. */
  readonly autoComplete: "current-password" | "new-password";
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly disabled: boolean;
  readonly describedBy?: string | undefined;
}) {
  const id = useId();
  const chosen = props.autoComplete === "new-password";
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        className={styles.control}
        name={props.name}
        type="password"
        autoComplete={props.autoComplete}
        required
        minLength={chosen ? ACCOUNT_PASSWORD_MIN_LENGTH : undefined}
        maxLength={ACCOUNT_PASSWORD_MAX_LENGTH}
        aria-describedby={props.describedBy}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </div>
  );
}

/**
 * A new password, typed twice, with what it has to be under it. The fields say they hold a new
 * password, which a password manager takes as its cue to offer one and keep it.
 */
export function NewPasswordFields(props: {
  readonly next: string;
  readonly confirm: string;
  readonly onNext: (value: string) => void;
  readonly onConfirm: (value: string) => void;
  readonly disabled: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const words = t.auth.password;
  return (
    <>
      <PasswordField
        label={words.next}
        autoComplete="new-password"
        name="new-password"
        value={props.next}
        onChange={props.onNext}
        disabled={props.disabled}
        describedBy={`${id}-hint`}
      />
      <PasswordField
        label={words.confirm}
        autoComplete="new-password"
        name="confirm-password"
        value={props.confirm}
        onChange={props.onConfirm}
        disabled={props.disabled}
      />
      <p id={`${id}-hint`} className={styles.hint}>
        {words.hint(ACCOUNT_PASSWORD_MIN_LENGTH)}
      </p>
    </>
  );
}

/**
 * Whether a page open at `here` is at another origin than the one the installation signs people
 * in at: the server takes a sign-in from the pages of that origin alone (ADR-0171), so a page
 * opened by an IP address or another name it answers under would only be refused.
 */
export function signsInElsewhere(here: string, origin: string): boolean {
  try {
    return new URL(origin).origin !== here;
  } catch {
    return false;
  }
}

/** Whether the server refused a sign-in for coming from another origin than its own pages'. */
export const refusedForOrigin = (error: unknown): boolean =>
  error instanceof ApiError && error.code === "auth.forbidden_origin";

/**
 * Where the form is: the email and the password, the password chosen after a first sign-in, or
 * the way to the origin the installation signs people in at, where this page is not.
 */
export type LocalSignInStep =
  | { readonly step: "credentials"; readonly problem?: PasswordProblem | undefined }
  | { readonly step: "elsewhere" }
  | {
      readonly step: "choose";
      readonly email: string;
      /** The password handed over, which the new one is set with. Held here alone. */
      readonly current: string;
      readonly problem?: PasswordProblem | undefined;
    };

/**
 * The email and password form of the sign-in dialog, and the step after a first sign-in. Once
 * the server has signed the browser in, the session is asked again, and the dialog, which is
 * there only for someone signed out, goes.
 */
export function LocalSignIn(props: {
  /** Where the form starts; a test starts it anywhere. */
  readonly initial?: LocalSignInStep;
  /**
   * The origin the installation signs people in at, its public origin, and the path of this
   * page there: where the page is open at another, the form gives way to a link to it.
   */
  readonly signInAt?: { readonly origin: string; readonly path: string } | undefined;
}) {
  const { t } = useI18n();
  const { refresh } = useSession();
  const id = useId();
  const [step, setStep] = useState<LocalSignInStep>(props.initial ?? { step: "credentials" });
  const [email, setEmail] = useState(props.initial?.step === "choose" ? props.initial.email : "");
  const [password, setPassword] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [working, setWorking] = useState(false);
  const words = t.auth.local;
  const origin = props.signInAt?.origin;

  // Where the page is open is the browser's to say, after the render the server made too.
  useEffect(() => {
    if (origin !== undefined && signsInElsewhere(window.location.origin, origin)) {
      setStep({ step: "elsewhere" });
    }
  }, [origin]);
  /** A refusal for the origin, which the look above may not see: the same way to the right one. */
  const refusedHere = (error: unknown): boolean => {
    if (origin === undefined || !refusedForOrigin(error)) {
      return false;
    }
    setStep({ step: "elsewhere" });
    return true;
  };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (working) {
      return;
    }
    setWorking(true);
    const typed = email.trim();
    try {
      const answer = await api.signInWithPassword({ email: typed, password });
      if (answer.status === "signed_in") {
        refresh();
      } else {
        setStep({ step: "choose", email: typed, current: password });
        setNext("");
        setConfirm("");
      }
      setPassword("");
    } catch (error) {
      if (!refusedHere(error)) {
        setStep({ step: "credentials", problem: problemOf(error, "refused") });
      }
    } finally {
      setWorking(false);
    }
  };

  const choose = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step.step !== "choose" || working) {
      return;
    }
    if (next !== confirm) {
      setStep({ ...step, problem: { kind: "mismatch" } });
      return;
    }
    setWorking(true);
    try {
      await api.setPassword({ email: step.email, current: step.current, password: next });
      refresh();
    } catch (error) {
      if (refusedHere(error)) {
        return;
      }
      const problem = problemOf(error, "expired");
      // A password handed over that no longer opens anything, or an account disabled since,
      // leaves nothing to choose: back to signing in, with what happened.
      setStep(
        problem.kind === "expired" || problem.kind === "disabled"
          ? { step: "credentials", problem }
          : { ...step, problem },
      );
    } finally {
      setWorking(false);
    }
  };

  if (step.step === "elsewhere" && props.signInAt !== undefined) {
    const host = hostOf(props.signInAt.origin);
    return (
      <div className={styles.signIn}>
        <Callout>{words.elsewhere.body(host)}</Callout>
        <a
          className={cx(ui.button, ui.primary, styles.submit)}
          href={`${props.signInAt.origin}${props.signInAt.path}`}
        >
          {words.elsewhere.open(host)}
        </a>
      </div>
    );
  }

  if (step.step === "choose") {
    return (
      <form className={styles.form} onSubmit={choose}>
        <div className={styles.heading}>
          <h3>{words.choose.title}</h3>
          <p>{words.choose.lead}</p>
        </div>
        {/* The account the new password is of, which a password manager keeps it under. */}
        <div className={styles.field}>
          <label htmlFor={`${id}-account`}>{words.email}</label>
          <input
            id={`${id}-account`}
            className={styles.control}
            name="email"
            type="email"
            autoComplete="username"
            readOnly
            value={step.email}
          />
        </div>
        <NewPasswordFields
          next={next}
          confirm={confirm}
          onNext={setNext}
          onConfirm={setConfirm}
          disabled={working}
        />
        {step.problem !== undefined && (
          <Callout tone="danger">{problemText(t, step.problem)}</Callout>
        )}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={working}>
            {working ? words.choose.submitting : words.choose.submit}
          </Button>
          <Button
            variant="ghost"
            disabled={working}
            onClick={() => setStep({ step: "credentials" })}
          >
            {words.choose.back}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className={styles.signIn}>
      <form className={styles.form} onSubmit={signIn}>
        <div className={styles.field}>
          <label htmlFor={`${id}-email`}>{words.email}</label>
          <input
            id={`${id}-email`}
            className={styles.control}
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={EMAIL_MAX_LENGTH}
            value={email}
            disabled={working}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <PasswordField
          label={words.password}
          autoComplete="current-password"
          name="password"
          value={password}
          onChange={setPassword}
          disabled={working}
        />
        {step.step === "credentials" && step.problem !== undefined && (
          <Callout tone="danger">{problemText(t, step.problem)}</Callout>
        )}
        <Button type="submit" variant="primary" className={styles.submit} disabled={working}>
          {working ? words.submitting : words.submit}
        </Button>
      </form>
      <p className={styles.help}>{words.help}</p>
    </div>
  );
}
