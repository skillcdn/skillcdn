import type {
  PackVisibility,
  RestDirectoryPack,
  RestDirectoryPacks,
  RestPackVisibility,
} from "@skillcdn/core";
import { type FormEvent, useId, useState } from "react";
import { type ApiError, manageApi } from "../../api/client.js";
import { Badge, Button } from "../../components/ui.js";
import type { ManageMessages } from "../../i18n/messages/manage-en.js";
import account from "../account.module.css";
import { LockIcon, OpenLockIcon } from "./icons.js";
import styles from "./manage.module.css";
import { Confirm, Dialog, failureOf, first, Row, Rows, useManageWords } from "./shared.js";

// Who reads a pack of the directory (ADR-0180): public, read by everyone who reaches the server,
// or private, read by administrators, the members a grant covers it for and the tokens that
// reach it. What a pack is comes from its own setting, else its owner's, else the installation's
// default, which is the server's configuration and not set here. The packs list says it for
// each pack and where it comes from; a pack's page sets the pack, and the Packs section sets an
// owner; each change is asked first, in words that say who stops or starts reading.

/** A setting as it is chosen: one of the two, or none, which follows the level above. */
export type Choice = PackVisibility | "follow";
type Setting = PackVisibility | null;

const choiceOf = (setting: Setting): Choice => setting ?? "follow";
const settingOf = (choice: Choice): Setting => (choice === "follow" ? null : choice);

/** The owner of a pack of the directory: `manuals` of `/local/manuals/device`. */
export const ownerOf = (address: string): string => address.split("/")[2] ?? "";

/** The name of a pack under its owner: `device` of `/local/manuals/device`. */
const nameOf = (address: string): string => address.split("/")[3] ?? "";

/** The installation's default, as the list says it or, from an older answer, as a pack shows it. */
export function defaultOf(directory: RestDirectoryPacks): PackVisibility {
  const said = directory.visibility?.default;
  if (said !== undefined) {
    return said;
  }
  return directory.items.find((pack) => pack.visibility?.from === "installation")?.visibility
    ?.effective === "private"
    ? "private"
    : "public";
}

/** An owner's own setting, where the list names one. */
export function ownerSettingOf(directory: RestDirectoryPacks, owner: string): Setting {
  return directory.visibility?.owners.find((entry) => entry.owner === owner)?.visibility ?? null;
}

/** Every owner the list knows, from its packs and from the settings, by name. */
export function ownersOf(directory: RestDirectoryPacks): readonly string[] {
  return [
    ...new Set([
      ...directory.items.map((pack) => ownerOf(pack.address)),
      ...(directory.visibility?.owners ?? []).map((entry) => entry.owner),
    ]),
  ]
    .filter((owner) => owner !== "")
    .sort();
}

/** Public or private, as a badge: private in the colour that reads first, with its lock. */
export function VisibilityBadge(props: {
  readonly value: PackVisibility;
  readonly title?: string;
}) {
  const k = useManageWords().packs.visibility;
  return props.value === "private" ? (
    <Badge tone="point" title={props.title}>
      <span className={styles.badgeIcon}>
        <LockIcon />
      </span>
      {k.private}
    </Badge>
  ) : (
    <Badge title={props.title}>{k.public}</Badge>
  );
}

/** Where what a pack is comes from, in words: its own setting, its owner's, or the default. */
export function fromText(w: ManageMessages, address: string, visibility: RestPackVisibility) {
  const k = w.packs.visibility.from;
  switch (visibility.from) {
    case "pack":
      return k.pack;
    case "owner":
      return k.owner(ownerOf(address));
    case "installation":
      return k.installation;
  }
}

/** What a change asks and then says. */
interface Question {
  readonly title: string;
  readonly body: string;
  readonly confirm: string;
  readonly tone: "danger" | "change";
  readonly said: string;
}

/** The question before a pack's setting changes: what it becomes, and who stops or starts reading. */
export function packQuestion(
  w: ManageMessages,
  address: string,
  visibility: RestPackVisibility,
  fallback: PackVisibility,
  setting: Setting,
): Question {
  const k = w.packs.visibility;
  const name = address.replace(/^\/local\//, "");
  const above =
    visibility.owner === null
      ? k.confirm.above.installation
      : k.confirm.above.owner(ownerOf(address));
  const after = setting ?? visibility.owner ?? fallback;
  const effect =
    after === visibility.effective
      ? k.confirm.stays(k.state[after])
      : after === "private"
        ? k.confirm.becomesPrivate
        : k.confirm.becomesPublic;
  return {
    title: setting === null ? k.confirm.title.follow(name, above) : k.confirm.title[setting](name),
    body: setting === null ? `${effect} ${k.confirm.follows(above)}` : effect,
    confirm: k.confirm.action[choiceOf(setting)],
    tone: after === "public" && visibility.effective === "private" ? "danger" : "change",
    said: setting === null ? k.said.follow(name, above) : k.said[setting](name),
  };
}

/** The question before an owner's setting changes: how many of its packs it changes, and how. */
export function ownerQuestion(
  w: ManageMessages,
  owner: string,
  packs: readonly RestDirectoryPack[],
  fallback: PackVisibility,
  setting: Setting,
): Question {
  const k = w.packs.visibility;
  const o = k.owners;
  const unset = packs.filter((pack) => pack.visibility?.own === null);
  const apart = packs.length - unset.length;
  const after = setting ?? fallback;
  const changing = unset.filter((pack) => pack.visibility?.effective !== after).length;
  const effect =
    changing === 0
      ? o.unchanged
      : after === "private"
        ? o.becomesPrivate(changing)
        : o.becomesPublic(changing);
  return {
    title: setting === null ? o.confirmTitle.follow(owner) : o.confirmTitle[setting](owner),
    body: apart > 0 ? `${effect} ${o.kept(apart)}` : effect,
    confirm: k.confirm.action[choiceOf(setting)],
    tone: after === "public" && changing > 0 ? "danger" : "change",
    said: setting === null ? o.said.follow(owner) : o.said[setting](owner),
  };
}

/** The three choices of a setting, each with what it means. */
function Choices(props: {
  readonly legend: string;
  readonly follow: string;
  readonly followHint: string;
  readonly publicHint: string;
  readonly privateHint: string;
  readonly value: Choice;
  readonly disabled: boolean;
  readonly onChoice: (choice: Choice) => void;
  /** Whether the first choice takes the focus of a dialog it opens in. */
  readonly first?: boolean;
}) {
  const k = useManageWords().packs.visibility;
  const name = useId();
  const options: readonly { choice: Choice; label: string; hint: string }[] = [
    { choice: "follow", label: props.follow, hint: props.followHint },
    { choice: "public", label: k.public, hint: props.publicHint },
    { choice: "private", label: k.private, hint: props.privateHint },
  ];
  return (
    <fieldset className={styles.fieldset} disabled={props.disabled}>
      <legend className={styles.legend}>{props.legend}</legend>
      <div className={styles.options}>
        {options.map((option) => (
          <label key={option.choice} className={styles.option}>
            <input
              {...(props.first === true && props.value === option.choice ? first : {})}
              type="radio"
              name={name}
              value={option.choice}
              checked={props.value === option.choice}
              onChange={() => props.onChoice(option.choice)}
            />
            <span>{option.label}</span>
            <small>{option.hint}</small>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Who reads one pack, on its page: what it is now and where that comes from, and the choice of
 * its own setting, applied after a question that says who stops or starts reading it.
 */
export function PackVisibilitySection(props: {
  readonly pack: RestDirectoryPack;
  readonly visibility: RestPackVisibility;
  readonly fallback: PackVisibility;
  readonly working: boolean;
  readonly onAsk: (setting: Setting) => void;
}) {
  const w = useManageWords();
  const k = w.packs.visibility;
  const { pack, visibility } = props;
  const owner = ownerOf(pack.address);
  const [choice, setChoice] = useState<Choice>(choiceOf(visibility.own));
  const above = visibility.owner ?? props.fallback;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.onAsk(settingOf(choice));
  };
  return (
    <section className={styles.section} aria-labelledby="pack-visibility">
      <div className={styles.sectionHead}>
        <h3 id="pack-visibility" className={account.subheading}>
          {k.title}
        </h3>
        <p className={account.hint}>{k.lead}</p>
      </div>
      <form className={styles.setting} onSubmit={submit}>
        <p className={styles.settingNow}>
          <VisibilityBadge value={visibility.effective} />
          <span>{fromText(w, pack.address, visibility)}</span>
        </p>
        <Choices
          legend={k.choices}
          follow={
            visibility.owner === null
              ? k.follow.installation(k.state[above])
              : k.follow.owner(owner, k.state[above])
          }
          followHint={k.followHint}
          publicHint={k.publicHint}
          privateHint={k.privateHint}
          value={choice}
          disabled={props.working}
          onChoice={setChoice}
        />
        <div className={styles.partActions}>
          <Button
            type="submit"
            variant="primary"
            disabled={props.working || settingOf(choice) === visibility.own}
          >
            {props.working ? k.applying : k.apply}
          </Button>
        </div>
      </form>
    </section>
  );
}

/**
 * Who reads each owner's packs, under the list of packs: an owner a row, with what its packs
 * are where they have no setting of their own, and the way to change it, in a dialog and then
 * after a question.
 */
export function OwnerVisibility(props: {
  readonly directory: RestDirectoryPacks;
  readonly onChanged: () => void;
}) {
  const w = useManageWords();
  const k = w.packs.visibility;
  const o = k.owners;
  const { directory } = props;
  const fallback = defaultOf(directory);
  const [open, setOpen] = useState<string>();
  const [said, setSaid] = useState("");
  if (directory.visibility === undefined) {
    return null;
  }
  return (
    <section className={styles.section} aria-labelledby="owner-visibility">
      <div className={styles.sectionHead}>
        <h3 id="owner-visibility" className={account.subheading}>
          {o.title}
        </h3>
        <p className={account.hint}>{o.lead(k.state[fallback])}</p>
      </div>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      {said !== "" && <p className={styles.said}>{said}</p>}
      <Rows label={o.list}>
        {ownersOf(directory).map((owner) => {
          const setting = ownerSettingOf(directory, owner);
          const packs = directory.items.filter((pack) => ownerOf(pack.address) === owner);
          const apart = packs.filter(
            (pack) => pack.visibility !== undefined && pack.visibility.own !== null,
          ).length;
          const now = setting ?? fallback;
          return (
            <Row
              key={owner}
              icon={now === "private" ? <LockIcon /> : <OpenLockIcon />}
              title={
                <>
                  <span className={styles.rowName}>{owner}</span>
                  <VisibilityBadge value={now} />
                </>
              }
              lines={[
                <>
                  <span>{setting === null ? o.fromDefault : o.set}</span>
                  <span>{o.packs(packs.length)}</span>
                  {apart > 0 && <span>{o.apart(apart)}</span>}
                </>,
              ]}
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={o.changeLabel(owner)}
                  onClick={() => {
                    setSaid("");
                    setOpen(owner);
                  }}
                >
                  {o.change}
                </Button>
              }
            />
          );
        })}
      </Rows>
      {open !== undefined && (
        <OwnerDialog
          owner={open}
          setting={ownerSettingOf(directory, open)}
          packs={directory.items.filter((pack) => ownerOf(pack.address) === open)}
          fallback={fallback}
          onDone={(done) => {
            setOpen(undefined);
            setSaid(done);
            props.onChanged();
          }}
          onClose={() => setOpen(undefined)}
        />
      )}
    </section>
  );
}

/** An owner's setting, chosen in a dialog and applied after the question over it. */
function OwnerDialog(props: {
  readonly owner: string;
  readonly setting: Setting;
  readonly packs: readonly RestDirectoryPack[];
  readonly fallback: PackVisibility;
  readonly onDone: (said: string) => void;
  readonly onClose: () => void;
}) {
  const w = useManageWords();
  const k = w.packs.visibility;
  const o = k.owners;
  const [choice, setChoice] = useState<Choice>(choiceOf(props.setting));
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ApiError>();
  const setting = settingOf(choice);
  const question = ownerQuestion(w, props.owner, props.packs, props.fallback, setting);
  const apply = () => {
    setWorking(true);
    setFailure(undefined);
    manageApi.setPackVisibility({ owner: props.owner }, setting).then(
      () => {
        setWorking(false);
        props.onDone(question.said);
      },
      (error: unknown) => {
        setWorking(false);
        setFailure(failureOf(error));
      },
    );
  };
  return (
    <Dialog title={o.dialog(props.owner)} lead={o.dialogLead} onClose={props.onClose}>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          setFailure(undefined);
          setAsking(true);
        }}
      >
        <Choices
          legend={o.choices}
          follow={o.follow(k.state[props.fallback])}
          followHint={o.followHint}
          publicHint={o.publicHint}
          privateHint={o.privateHint}
          value={choice}
          disabled={working}
          onChoice={setChoice}
          first
        />
        <div className={styles.dialogActions}>
          <Button onClick={(event) => event.currentTarget.closest("dialog")?.close()}>
            {w.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={setting === props.setting}>
            {k.apply}
          </Button>
        </div>
      </form>
      {asking && (
        <Confirm
          title={question.title}
          body={question.body}
          confirm={question.confirm}
          tone={question.tone}
          working={working}
          failure={failure}
          onConfirm={apply}
          onClose={() => {
            setAsking(false);
            setFailure(undefined);
          }}
        />
      )}
    </Dialog>
  );
}

/** For the pack page: the pack's name under its owner, as the setting's route takes it. */
export const packOf = (address: string) => ({ owner: ownerOf(address), name: nameOf(address) });
