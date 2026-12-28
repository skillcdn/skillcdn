import {
  type Address,
  compactSummary,
  formatAddress,
  LOCAL_HOST_KEY,
  type RestMount,
  ROOT_PATH,
  shellLine,
} from "@skillcdn/core";
import { useRef, useState } from "react";
import { track } from "../analytics.js";
import { useFeatures } from "../features.js";
import { useI18n } from "../i18n/index.js";
import { Link } from "../navigation.js";
import { accountHref, docsHref, tokensHref } from "../router.js";
import { ClientIcon } from "./client-icon.js";
import { CodeBlock, CopyButton } from "./code-block.js";
import {
  CLIENT_DETAILS,
  CONNECT_CLIENTS,
  type ConnectClient,
  clientConfiguration,
  clientListing,
  clientSignInCommand,
  isTerminalClient,
  vscodeAddCommand,
} from "./connect-clients.js";
import styles from "./connect-guide.module.css";
import { ConnectWalkthrough } from "./connect-walkthrough.js";
import { Tabs } from "./tabs.js";
import { Callout, cx } from "./ui.js";
import ui from "./ui.module.css";

/**
 * A name an MCP client can show for the server: the name the repository gives itself in its
 * manifest, else the mounted directory, else the repository; as a slug, since clients use it as
 * a key. A name with no letter of a slug in it, such as one written in Hangul, gives way to the
 * address, so that two packs with such names are not added under one key.
 */
export function serverNameOf(address: Address, manifestName?: string | null): string {
  const last = address.path.split("/").at(-1);
  const where = last === undefined || last === "" ? address.repo : last;
  for (const base of [manifestName, where]) {
    const name = (base ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (name.length > 0) return name;
  }
  return "skills";
}

/** How much of a description an app's form is given: a sentence or two, as such a field holds. */
const DESCRIPTION_LENGTH = 160;

/** A link that opens the client with the server filled in. */
export function cursorInstallLink(name: string, url: string): string {
  const config = btoa(JSON.stringify({ url }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(config)}`;
}

export function vscodeInstallLink(name: string, url: string): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type: "http", url }))}`;
}

/**
 * Claude's add-connector dialog with the name and the address filled in, which Claude marks as
 * having come from a link and asks the person to confirm (the format its connector docs give).
 */
export function claudeInstallLink(name: string, url: string): string {
  const query = new URLSearchParams({
    modal: "add-custom-connector",
    connectorName: name,
    connectorUrl: url,
  });
  return `https://claude.ai/customize/connectors?${query}`;
}

/**
 * The page of a client's directory that the guide of an address leads with, where the pack names
 * one (ADR-0209). A listing is of the repository's own address, so the page of that address
 * alone has it: an address with a ref or a path is of one version or of one folder, which the
 * listing does not speak for.
 */
export function listingOf(
  client: ConnectClient,
  address: Address,
  mount: RestMount | undefined,
): string | undefined {
  if (address.ref !== undefined || address.path !== ROOT_PATH) {
    return undefined;
  }
  const manifest = mount?.index.status === "ready" ? mount.index.manifest : undefined;
  return clientListing(client, manifest?.listings ?? []);
}

/** The guide of one client: its three steps and what stands around them. Exported for its tests. */
export function ClientGuide({
  client,
  origin,
  address,
  name,
  url,
  description,
  signIn,
  privatePack = false,
  listing,
}: {
  readonly client: ConnectClient;
  /** The origin of the deployment, which the command is told where the repository is private. */
  readonly origin: string;
  readonly address: Address;
  readonly name: string;
  readonly url: string;
  readonly description: string;
  /** The repository is private: the app has to sign in as its person before it can read it. */
  readonly signIn: boolean;
  /** A private pack of this server's own: the app reads it with a token (ADR-0180). */
  readonly privatePack?: boolean;
  /** The page of this client's directory that the pack names as its listing (`listingOf`). */
  readonly listing?: string | undefined;
}) {
  const { t, language } = useI18n();
  const { cliInstall } = useFeatures();
  const c = t.connect.clients[client];
  const addressShown = useRef<HTMLElement>(null);
  const shellShown = useRef<HTMLParagraphElement>(null);
  const details = CLIENT_DETAILS[client];
  const terminal = isTerminalClient(client);
  /** The pack as the command takes it: the address without its leading slash. */
  const packName = formatAddress(address).slice(1);
  /**
   * What to tell an agent with a shell, so that it sets the command up itself: the pack spelled
   * for every shell in the line to run, since a ref or a path may hold `( ) ' ! *`, or, where no
   * spelling is taken by all of them, no line and the pack in quotes for the agent to spell.
   */
  const packWord = shellLine([packName]);
  const shellMessage = signIn
    ? t.connect.shell.privateMessage(packName, packWord, origin, cliInstall)
    : t.connect.shell.message(packName, packWord, cliInstall);
  const install =
    client === "cursor"
      ? cursorInstallLink(name, url)
      : client === "vscode"
        ? vscodeInstallLink(name, url)
        : client === "claude"
          ? claudeInstallLink(name, url)
          : undefined;
  const configuration = clientConfiguration(client, name, url, signIn);
  const signInCommand = signIn ? clientSignInCommand(client, name) : undefined;
  const addressCard = (
    <div className={styles.copyAddress}>
      <div className={styles.copyLabel}>
        <span className={styles.linkSymbol} aria-hidden="true">
          ↗
        </span>
        <div>
          <strong>{t.connect.copyTitle}</strong>
          <p>{t.connect.copyHint}</p>
        </div>
      </div>
      <div className={styles.copyField}>
        <code ref={addressShown}>{url}</code>
        <CopyButton
          text={url}
          target={addressShown}
          label={t.connect.copyButton}
          variant="primary"
          size="md"
          onCopied={() => track("connect_start", { client, method: "copy_address" })}
        />
      </div>
    </div>
  );
  // A client that takes a link with the server filled in leads with that link, where the
  // address would otherwise be: the one step that does most of the work comes first, and the
  // address waits under manual setup for whoever needs it. Where the pack's listing leads the
  // tab, that is the one action that stands out, and this link is drawn as the second.
  const installCard = install !== undefined && (
    <div className={styles.installCard}>
      <div className={styles.copyLabel}>
        <span className={styles.linkSymbol} aria-hidden="true">
          ↗
        </span>
        <div>
          <strong>{t.connect.installTitle(c.label)}</strong>
          <p>{t.connect.installHint}</p>
        </div>
      </div>
      {/* A page opens beside this one; a link into an app on the computer has no tab to open. */}
      <a
        className={cx(
          ui.button,
          listing === undefined ? ui.primary : ui.secondary,
          styles.openLink,
        )}
        href={install}
        target={install.startsWith("https://") ? "_blank" : undefined}
        rel={install.startsWith("https://") ? "noopener noreferrer" : undefined}
        onClick={() => track("connect_start", { client, method: "install" })}
      >
        {t.connect.add(c.label)}
        <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
  return (
    <div className={styles.clientGuide}>
      {/* Where the pack names its page in this client's directory, that page comes first. The
          address is the pack's own word: the link is marked as one somebody else wrote, and the
          line under it says whose word it is and vouches for nothing. The steps follow as they
          are without a listing, under a heading that says what they are, but for the link that
          fills the app's dialog, which is then the second action and drawn so. */}
      {listing !== undefined && (
        <>
          <div className={styles.listing}>
            <a
              className={cx(ui.button, ui.primary, styles.openLink, styles.listingLink)}
              href={listing}
              target="_blank"
              rel="noopener nofollow ugc"
              onClick={() => track("connect_start", { client, method: "listing" })}
            >
              {t.connect.listing.open(c.label)}
              <span aria-hidden="true">↗</span>
            </a>
            <p className={styles.hint}>{t.connect.listing.note}</p>
          </div>
          <h3 className={styles.yourself}>{t.connect.listing.yourself}</h3>
        </>
      )}
      {install === undefined ? addressCard : installCard}
      <div className={styles.guideHeading}>
        <div>
          <h3>{t.connect.follow(c.label)}</h3>
          <p className={styles.hint}>{t.connect.guideHint}</p>
        </div>
        {install === undefined && details.web !== undefined && (
          <a
            className={cx(ui.button, ui.secondary, styles.openLink)}
            href={details.web}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track("connect_start", { client, method: "open" })}
          >
            {t.connect.open(c.label)}
            <span aria-hidden="true">↗</span>
          </a>
        )}
      </div>
      <ConnectWalkthrough
        key={`${client}-${language}`}
        client={client}
        name={name}
        url={url}
        description={description}
        signIn={signIn}
      />
      {privatePack && (
        <Callout title={t.connect.privatePack.title}>
          <p>
            {t.connect.privatePack.body}{" "}
            <Link href={accountHref("tokens")}>{t.connect.privatePack.action}</Link>
          </p>
        </Callout>
      )}
      {/* What a private repository adds: the app signs in, once, and how this app starts it. */}
      {signIn && (
        <Callout title={t.connect.private.title}>
          <p>{t.connect.private.body}</p>
          <p>{t.connect.private.signIn[client]}</p>
          <p>
            {t.connect.private.headless}{" "}
            <Link href={tokensHref(address)}>{t.connect.private.headlessAction}</Link>
          </p>
        </Callout>
      )}
      {terminal ? (
        <>
          {configuration === undefined ? (
            <p className={styles.hint}>{t.connect.noCommand}</p>
          ) : (
            <CodeBlock
              code={configuration}
              label={t.connect.preview.terminal}
              copy
              onCopied={() => track("connect_start", { client, method: "copy_config" })}
            />
          )}
          {signInCommand !== undefined && (
            <CodeBlock
              code={signInCommand}
              label={t.connect.preview.terminal}
              copy
              onCopied={() => track("connect_start", { client, method: "copy_command" })}
            />
          )}
        </>
      ) : (
        install !== undefined && (
          <details className={styles.manual}>
            <summary>{t.connect.manual}</summary>
            {addressCard}
            {client !== "claude" && configuration !== undefined && (
              <CodeBlock
                code={configuration}
                copy
                onCopied={() => track("connect_start", { client, method: "copy_config" })}
              />
            )}
            {client === "vscode" && (
              <CodeBlock
                code={vscodeAddCommand(name, url)}
                label={t.connect.preview.terminal}
                copy
                onCopied={() => track("connect_start", { client, method: "copy_command" })}
              />
            )}
          </details>
        )
      )}
      <div className={styles.support}>
        <p>{c.note}</p>
        <details>
          <summary>{t.connect.help}</summary>
          <p>{t.connect.helpBody}</p>
          <p>{t.connect.nameHint(name)}</p>
          {details.docs !== undefined && (
            <a href={details.docs} target="_blank" rel="noopener noreferrer">
              {t.connect.official}
              <span aria-hidden="true"> ↗</span>
            </a>
          )}
        </details>
      </div>
      {/* An agent with a shell has a way without an MCP server: the skillcdn command, which the
          agent sets up itself when told to. Said as what to tell it, as the first message is. */}
      {(terminal || client === "other") && (
        <div className={styles.shell}>
          <h4>{t.connect.shell.title}</h4>
          <p>{t.connect.shell.lead}</p>
          <div className={styles.messageBubble}>
            <p ref={shellShown}>{shellMessage}</p>
            <CopyButton
              text={shellMessage}
              target={shellShown}
              label={t.connect.shell.copy}
              variant="secondary"
              size="md"
              onCopied={() => track("connect_start", { client, method: "copy_shell" })}
            />
          </div>
          <p>{signIn ? t.connect.shell.privateRest : t.connect.shell.rest}</p>
          <p>
            <Link href={`${docsHref("use-skills")}#from-a-shell-without-mcp`}>
              {t.connect.shell.link}
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}

export function ConnectGuide({
  origin,
  address,
  mount,
}: {
  readonly origin: string;
  readonly address: Address;
  readonly mount: RestMount | undefined;
}) {
  const { t } = useI18n();
  // The client the visitor is looking at, for what the first message is copied for.
  const [chosen, setChosen] = useState<ConnectClient>(CONNECT_CLIENTS[0]);
  const messageShown = useRef<HTMLParagraphElement>(null);
  const url = `${origin}${formatAddress(address)}`;
  const manifest = mount?.index.status === "ready" ? mount.index.manifest : undefined;
  const name = serverNameOf(address, manifest?.name);
  // A private repository of a git host is opened by signing in; a private pack of this
  // server's own directory, with a token made for it (ADR-0180).
  const privatePack = mount?.repository.visibility === "private" && address.host === LOCAL_HOST_KEY;
  const signIn = mount?.repository.visibility === "private" && !privatePack;
  // What an app that asks for a description is told: the repository's own words, shortened to
  // what such a field holds, so that an agent choosing among servers knows what this one is for.
  const repository =
    mount === undefined
      ? `${address.owner}/${address.repo}`
      : `${mount.repository.owner}/${mount.repository.name}`;
  const description = compactSummary(
    manifest?.description ?? mount?.repository.description ?? t.connect.describes(repository),
    DESCRIPTION_LENGTH,
  );
  // The message names the server as the steps told the visitor to name it, so that an agent with
  // other servers and skills connected is asked about this one and not about everything it has.
  const message = t.connect.firstMessage.text(name);
  const tabs = CONNECT_CLIENTS.map((client) => ({
    id: client,
    label: t.connect.clients[client].label,
    icon: <ClientIcon client={client} />,
    content: (
      <ClientGuide
        key={client}
        client={client}
        origin={origin}
        address={address}
        name={name}
        url={url}
        description={description}
        signIn={signIn}
        privatePack={privatePack}
        listing={listingOf(client, address, mount)}
      />
    ),
  }));

  return (
    <section className={styles.guide} aria-labelledby="connect-title">
      <header className={styles.header}>
        <p className={styles.eyebrow}>
          <span aria-hidden="true">✦</span>
          {t.connect.eyebrow}
        </p>
        <h2 id="connect-title">{t.connect.title}</h2>
        <p className={styles.lead}>{t.connect.lead}</p>
      </header>
      <div className={styles.choose}>
        <h3>{t.connect.choose}</h3>
        <p className={styles.hint}>{t.connect.pickHint}</p>
      </div>
      <Tabs
        label={t.connect.clientsLabel}
        tabs={tabs}
        variant="tiles"
        onChange={(id) => {
          const client = CONNECT_CLIENTS.find((candidate) => candidate === id);
          if (client !== undefined) {
            setChosen(client);
            track("connect_client", { client });
          }
        }}
      />
      <div className={styles.firstMessage}>
        <div className={styles.messageHeading}>
          <span className={styles.messageIcon} aria-hidden="true">
            ✧
          </span>
          <div>
            <h3>{t.connect.firstMessage.label}</h3>
            <p className={styles.hint}>{t.connect.firstMessage.hint}</p>
          </div>
        </div>
        <div className={styles.messageBubble}>
          <p ref={messageShown}>{message}</p>
          <CopyButton
            text={message}
            target={messageShown}
            label={t.connect.firstMessage.copy}
            variant="secondary"
            size="md"
            onCopied={() => track("message_copy", { client: chosen })}
          />
        </div>
      </div>
    </section>
  );
}
