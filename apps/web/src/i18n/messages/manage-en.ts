// The words of the pages of an installation's administrators (ADR-0175). They are not in the
// packs every page loads: only the part of the bundle that holds those pages imports them, so
// that a visitor who never opens the pages loads none of this.

/** A size in the unit that keeps it short. */
const size = (bytes: number): string => {
  if (bytes < 1024) {
    return bytes === 1 ? "1 byte" : `${bytes.toLocaleString("en")} bytes`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString("en", { maximumFractionDigits: 1 })} ${units[unit]}`;
};

/** A count with its noun, one or many. */
const many = (count: number, one: string, more: string): string =>
  `${count.toLocaleString("en")} ${count === 1 ? one : more}`;

/** Who did something in the record: the operator, nobody known, an account or a token. */
export type RecordWho =
  | { readonly kind: "operator" }
  | { readonly kind: "nobody" }
  | { readonly kind: "account"; readonly name: string }
  | { readonly kind: "token"; readonly name: string };

/** An event of the record, as much as its sentence needs. */
export interface RecordEvent {
  /** The action, in the server's vocabulary: `pack_token.made`. */
  readonly action: string;
  readonly who: RecordWho;
  /**
   * What it was done to, in words: a person by their email, a pack by its name, a token by its
   * label; null where nothing is known.
   */
  readonly on: string | null;
  /** For a grant, what it reaches, in words. */
  readonly reach: string | null;
  /** For a grant, what it allows. */
  readonly may: "read" | "publish" | null;
  /**
   * For who reads packs (ADR-0180): what it was set to, `unset` where the setting was taken
   * away, and whether it was an owner's, whose name is then `on`, or one pack's.
   */
  readonly visibility?: {
    readonly to: "public" | "private" | "unset";
    readonly owner: boolean;
  } | null;
  /** Whether it was done; else it was tried and refused, or failed. */
  readonly done: boolean;
  /** The action in a word or two, for one the sentences do not know. */
  readonly named: string;
}

/** Who acted, at the head of a sentence. */
const subject = (who: RecordWho): string => {
  switch (who.kind) {
    case "operator":
      return "The operator";
    case "nobody":
      return "Someone unknown";
    case "account":
      return who.name;
    case "token":
      return `The token "${who.name}"`;
  }
};

/** What happened, as a sentence: who did what to what, or tried to. */
const sentence = (event: RecordEvent): string => {
  const who = subject(event.who);
  const on = event.on;
  const either = (did: string, tried: string): string =>
    `${who} ${event.done ? did : `tried to ${tried}`}`;
  const person = on ?? "a person";
  const pack = on ?? "a pack";
  const token = on === null ? "a token" : `the token "${on}"`;
  const reach = event.reach ?? "packs";
  switch (event.action) {
    case "account.signed_in":
      return either("signed in", "sign in");
    case "account.sign_in_refused":
      return on === null ? "A sign-in was refused" : `A sign-in as ${on} was refused`;
    case "account.password_changed":
      return either("chose a new password", "change their password");
    case "account.made":
      return either(`added ${person}`, `add ${person}`);
    case "account.changed":
      return either(`changed ${person}`, `change ${person}`);
    case "account.password_reset":
      return either(`reset the password of ${person}`, `reset the password of ${person}`);
    case "account.disabled":
      return either(`disabled ${person}`, `disable ${person}`);
    case "account.enabled":
      return either(`enabled ${person}`, `enable ${person}`);
    case "grant.made":
      return event.may === "publish"
        ? either(`let ${person} publish ${reach}`, `let ${person} publish ${reach}`)
        : either(`let ${person} read ${reach}`, `let ${person} read ${reach}`);
    case "grant.removed":
      return either(`stopped ${person} reaching ${reach}`, `stop ${person} reaching ${reach}`);
    case "pack_token.made":
      return either(`made ${token}`, `make ${token}`);
    case "pack_token.ended":
      return either(`disconnected ${token}`, `disconnect ${token}`);
    case "pack.published":
      return either(`published ${pack}`, `publish ${pack}`);
    case "pack.restored":
      return either(`put back a version of ${pack}`, `put back a version of ${pack}`);
    case "pack.withdrawn":
      return either(`withdrew ${pack}`, `withdraw ${pack}`);
    case "index.requested":
      return either(`asked to index ${pack}`, `ask to index ${pack}`);
    case "pack.visibility_set": {
      const set = event.visibility ?? null;
      const what = set?.owner === true ? `every pack of ${on ?? "an owner"}` : pack;
      if (set === null) {
        return either(`changed who reads ${what}`, `change who reads ${what}`);
      }
      if (set.to === "unset") {
        const above = set.owner ? "the server's default" : "the setting above";
        return either(`let ${what} follow ${above}`, `let ${what} follow ${above}`);
      }
      return either(`made ${what} ${set.to}`, `make ${what} ${set.to}`);
    }
    case "operator.refused":
      return "A request to the admin API was refused";
    default:
      return `${who}: ${event.named}`;
  }
};

export const manageEn = {
  metaTitle: "Manage this server | SkillCDN",
  title: "Manage this server",
  navigation: "Sections of managing this server",
  sections: {
    overview: "Overview",
    people: "People",
    tokens: "Tokens",
    packs: "Packs",
    record: "Record",
  },
  size,
  /** Above what the server refused: its sentence, or ours where we know the code. */
  failed: "That didn't go through",
  cancel: "Cancel",
  done: "Done",
  close: "Close",
  /** How the rest of a list is said once its first few are shown. */
  andMore: (count: number) => `+${count} more`,
  /** What a token or a grant reaches, in words. */
  reach: {
    all: "Every pack",
    owner: (owner: string) => `Every pack of ${owner}`,
    pack: (owner: string, name: string) => `${owner}/${name}`,
    search: "Find a pack",
  },
  /** What the server said, in our words, for the refusals a person here meets most. */
  errors: {
    "account.exists": "An account has this email already.",
    "account.last_admin":
      "This is the last enabled administrator. Make another administrator first.",
    "account.limit": "The server holds as many accounts as it may.",
    "account.busy": "Too many passwords are being made at once. Try again in a moment.",
    "grant.limit":
      "The account holds as many grants as it may. Remove one, or give the packs of an owner at once.",
    "grant.invalid":
      "That address names no packs. Use /local, /local/<owner> or /local/<owner>/<name>.",
    "token.limit": "The server holds as many tokens as it may. Disconnect one first.",
    "token.not_a_pack":
      "A token reaches /local, /local/<owner> or /local/<owner>/<name>, and nothing else.",
    "publish.in_progress":
      "Something else is being done to this pack right now. Try again once it has ended.",
    "publish.not_found": "There is no such pack, or no such version of it.",
    "publish.busy": "The server is busy with other uploads. Try again shortly.",
    "embeddings.unavailable":
      "This server indexes a pack when it is next read. Indexing it now takes the search by meaning, which is not set up here.",
  } as Record<string, string>,

  overview: {
    lead: "How this server stands: who signs in, the tokens agents hold and the packs it serves, what needs a look, and what was done last.",
    tiles: "This server at a glance",
    people: {
      count: (count: number) => many(count, "person", "people"),
      admins: (count: number) => many(count, "administrator", "administrators"),
      disabled: (count: number) => `${count.toLocaleString("en")} disabled`,
    },
    tokens: {
      count: (count: number) => many(count, "token", "tokens"),
      publish: (count: number) => `${count.toLocaleString("en")} publish`,
      ending: (count: number) => `${count.toLocaleString("en")} ending soon`,
      ended: (count: number) => `${count.toLocaleString("en")} ended`,
      none: "None ending soon",
    },
    packs: {
      count: (count: number) => many(count, "pack", "packs"),
      ready: (count: number) => `${count.toLocaleString("en")} indexed`,
      indexing: (count: number) => `${count.toLocaleString("en")} indexing`,
      failed: (count: number) => `${count.toLocaleString("en")} failed`,
    },
    attention: {
      title: "What needs a look",
      label: "Things that need a look",
      none: "Nothing needs a look right now",
      noneBody:
        "People who haven't chosen a password, tokens about to end and packs that couldn't be indexed show up here.",
      waiting: (who: string) => `${who} hasn't chosen a password yet`,
      added: (when: string) => `Added ${when}`,
      ending: (label: string) => `The token "${label}" ends soon`,
      ended: (label: string) => `The token "${label}" has ended`,
      failed: (pack: string) => `${pack} couldn't be indexed`,
      code: (code: string) => `Reason: ${code}`,
      view: "View",
      viewLabel: (what: string) => `View: ${what}`,
      notAll: (count: number) =>
        `Only the first ${count.toLocaleString("en")} of each are listed here; the sections list them all.`,
    },
    latest: {
      title: "Latest in the record",
      all: "See the whole record",
    },
  },

  people: {
    lead: "Everyone who signs in to this server. An administrator manages everything here and reaches every pack; a member reads, or publishes, only the packs given to them.",
    add: "Add a person",
    list: "People of this server",
    search: "Search by name or email",
    filters: {
      label: "Show",
      all: "All",
      admin: "Administrators",
      member: "Members",
      disabled: "Disabled",
    },
    shown: (count: number) => `${many(count, "person", "people")} shown`,
    noMatch: {
      title: "Nobody matches",
      body: "Try another name or email, or show everyone.",
      action: "Show everyone",
    },
    form: {
      title: "Add a person",
      lead: "They sign in with their email and a one-time password you hand them, then choose their own.",
      email: "Email",
      emailHint: "What they sign in with. It can't be changed later.",
      name: "Name",
      nameHint: "Optional: how they're shown on these pages.",
      role: "Role",
      roles: { admin: "Administrator", member: "Member" },
      roleHints: {
        admin: "Manages people, tokens and packs here, and reaches every pack.",
        member: "Reaches only the packs given below.",
      },
      reads: "Packs they reach",
      readsHint:
        "Choose from the packs of this server, or type an address: /local for every pack, /local/<owner> for the packs of an owner, /local/<owner>/<name> for one.",
      typed: "Or type an address",
      may: "What they may do there",
      mays: { read: "Read", publish: "Read and publish" },
      mayHints: {
        read: "They read these packs, and so do the tokens they make for their agents.",
        publish:
          "They publish these packs too. Whoever publishes a pack decides what the agents that read it are told.",
      },
      adminReadsAll: "An administrator reaches every pack: there is nothing to choose.",
      submit: "Add the person",
      submitting: "Adding…",
    },
    made: {
      title: (email: string) => `${email} can sign in now`,
      body: "Hand them this one-time password. It is shown only now and never again; at their first sign-in they choose their own.",
      password: "One-time password",
    },
    you: "You",
    noName: "No name",
    state: {
      enabled: "Enabled",
      disabled: "Disabled",
      waiting: "Hasn't chosen a password yet",
    },
    reads: {
      admin: "Every pack, as an administrator",
      none: "Nothing to read yet",
    },
    publishes: "Publishes",
    manage: "Manage",
    manageLabel: (who: string) => `Manage ${who}`,
    panel: {
      added: (when: string) => `Added ${when}`,
      name: "Name",
      nameHint: "Leave it empty for no name.",
      saveName: "Save the name",
      role: "Role",
      saveRole: "Change the role",
      lastAdmin:
        "The last enabled administrator can't be disabled or made a member. Make another administrator first.",
      grants: "Packs they reach",
      grantsAdmin:
        "An administrator reaches every pack. What is given here counts again once they are a member.",
      noGrants: "Nothing given yet.",
      remove: "Remove",
      removeLabel: (reach: string) => `Stop them reaching ${reach}`,
      letPublish: "Let them publish",
      letPublishLabel: (reach: string) => `Let them publish ${reach} too`,
      readOnly: "Read only",
      readOnlyLabel: (reach: string) => `Let them only read ${reach}`,
      giveMore: "Give more packs",
      give: "Give",
      access: "Password and access",
      self: "Your own password is changed on your account page:",
      resetLead:
        "A new one-time password replaces theirs and signs them out everywhere; you hand it over.",
      disableLead: "They're signed out everywhere and can't sign in until enabled again.",
      enableLead: "They can sign in again with the password they have.",
    },
    reset: {
      action: "Reset password",
      label: (who: string) => `Reset the password of ${who}`,
      title: (who: string) => `Reset the password of ${who}?`,
      body: "They get a new one-time password, which you hand over. The password they use stops working, and every browser they're signed in on is signed out now.",
      confirm: "Reset the password",
      madeTitle: (who: string) => `A new one-time password for ${who}`,
      madeBody:
        "Hand it over. It is shown only now and never again; at their next sign-in they choose their own. They've been signed out everywhere.",
    },
    disable: {
      action: "Disable",
      label: (who: string) => `Disable ${who}`,
      title: (who: string) => `Disable ${who}?`,
      body: "They're signed out everywhere now and can't sign in until the account is enabled again. Nothing of theirs is removed.",
      confirm: "Disable the account",
    },
    enable: {
      action: "Enable",
      label: (who: string) => `Enable ${who}`,
    },
    said: {
      made: (who: string) => `Added ${who}.`,
      saved: (who: string) => `Saved the changes to ${who}.`,
      disabled: (who: string) => `Disabled ${who}.`,
      enabled: (who: string) => `Enabled ${who}.`,
    },
    none: {
      title: "No accounts yet",
      body: "Add the first person who signs in to this server.",
    },
  },

  tokens: {
    lead: "A token lets an agent read or publish packs of this server without anyone signing in. Whoever holds one can do what it allows, so hand it over as you would a password.",
    make: "Make a token",
    list: "Tokens of this server",
    form: {
      title: "Make a token",
      lead: "The token is shown once, with the lines its agent is given.",
      label: "Label",
      labelHint: "Whose agent holds it, so that you know it in this list and in the record.",
      labelPlaceholder: "e.g. the handbook's author",
      reach: "Reaches",
      reachHint:
        "Give the narrowest reach that does the work: one pack, the packs of one owner, or every pack.",
      typed: "Another address…",
      typedLabel: "Address",
      typedPlaceholder: "/local/<owner>/<name>",
      may: "It may",
      mays: { read: "Read", publish: "Publish" },
      mayHints: {
        read: "Reads the packs it reaches, where packs are read with a token.",
        publish:
          "Publishes the packs it reaches, and reads them. Whoever publishes a pack decides what the agents that read it are told.",
      },
      ends: "Ends",
      lifetime: (days: number) => (days === 365 ? "In 1 year" : `In ${days} days`),
      never: "Never",
      submit: "Make the token",
      submitting: "Making…",
    },
    made: {
      title: "Copy the token now",
      body: "It is shown only now and never again. Whoever holds it can do what it allows until it ends or is disconnected.",
      token: "Token",
      give: "What the agent is given",
      publish: "To publish, in the agent's environment",
      publishHint: "Put the folder of the pack and its address in place of the ones in this line.",
      read: "To read, the header its MCP client sends",
      server: "The pack's MCP server",
    },
    mays: { read: "Reads", publish: "Publishes" },
    madeBy: (who: string) => `Made by ${who}`,
    operator: "the operator",
    unknown: "an account no longer here",
    madeAt: (when: string) => `Made ${when}`,
    lastUsed: (when: string) => `Last used ${when}`,
    neverUsed: "Never used",
    ends: (when: string) => `Ends ${when}`,
    endedAt: (when: string) => `Ended ${when}`,
    noEnd: "Never ends",
    end: {
      action: "Disconnect",
      label: (label: string) => `Disconnect the token ${label}`,
      title: (label: string) => `Disconnect the token "${label}"?`,
      body: "An agent that holds it is refused from its next request on. This can't be undone: make a new token if one is needed again.",
      confirm: "Disconnect",
    },
    said: {
      made: "Made the token.",
      ended: (label: string) => `Disconnected the token ${label}.`,
    },
    none: {
      title: "No tokens",
      body: "Make one for an agent that has no one to sign in.",
    },
    unavailable: {
      title: "This server makes no tokens",
      body: "Its packs are read without a token and nothing is published to it, so a token would open nothing.",
    },
  },

  packs: {
    lead: "The packs of this server: the commit served, when it was published and by whom, and how far it is indexed.",
    list: "Packs of this server",
    files: (files: number, bytes: string) => `${many(files, "file", "files")} · ${bytes}`,
    sizeTitle: "Size",
    commit: "Commit",
    noCommit: "Not read yet",
    unknown: "Not known",
    notPublished: "Not published here",
    /** Who published, after the moment it was. */
    by: {
      operator: "by the operator",
      token: (label: string) => `with the token "${label}"`,
      tokenOf: (label: string, who: string) => `with the token "${label}" of ${who}`,
      account: (email: string) => `by ${email}`,
      unknown: "by someone not known",
    },
    published: (when: string) => `Published ${when}`,
    index: {
      title: "Index",
      pending: "Waiting",
      indexing: "Indexing",
      ready: "Indexed",
      failed: "Failed",
      none: "Not indexed",
    },
    manage: "Manage",
    manageLabel: (address: string) => `Manage ${address}`,
    none: {
      title: "No packs yet",
      body: "A pack shows here once it is published to this server or copied into its folder of packs.",
    },
    unavailable: {
      title: "This server has no packs of its own",
      body: "It serves the repositories of a git host, which are managed there.",
    },
    publications: {
      title: "Publications",
      lead: "Every publish, put-back and withdrawal, newest first.",
      /** What was done, as a sentence after who did it. */
      did: {
        publish: (pack: string) => `published ${pack}`,
        restore: (pack: string) => `put back a version of ${pack}`,
        withdraw: (pack: string) => `withdrew ${pack}`,
      },
      tried: {
        publish: (pack: string) => `tried to publish ${pack}`,
        restore: (pack: string) => `tried to put back a version of ${pack}`,
        withdraw: (pack: string) => `tried to withdraw ${pack}`,
      },
      who: {
        operator: "The operator",
        token: (label: string) => `The token "${label}"`,
        account: (email: string) => email,
      },
      unchanged: "Nothing changed",
      refused: "Refused",
      because: (code: string) => `Reason: ${code}`,
      commits: (before: string, after: string) => `${before} → ${after}`,
      more: "Show older",
      none: {
        title: "Nothing published yet",
        body: "Each publish, put-back and withdrawal shows here.",
      },
    },
    /** Who reads a pack (ADR-0180), on its row, its page and for each owner. */
    visibility: {
      title: "Who reads it",
      public: "Public",
      private: "Private",
      /** The same within a sentence. */
      state: { public: "public", private: "private" },
      /** Where what a pack is comes from. */
      from: {
        pack: "Set for this pack",
        owner: (owner: string) => `As set for every pack of ${owner}`,
        installation: "As the server's default",
      },
      lead: "A public pack is read by everyone who reaches this server. A private one is read by administrators, the members a grant gives it to and the tokens that reach it; to anyone else it is not there.",
      choices: "Who reads this pack",
      follow: {
        owner: (owner: string, state: string) => `Follow the setting of ${owner} (now ${state})`,
        installation: (state: string) => `Follow the server's default (now ${state})`,
      },
      followHint: "It changes when the setting above does.",
      publicHint: "Everyone who reaches this server reads it, without signing in.",
      privateHint:
        "Only administrators, the members a grant gives it to and the tokens that reach it.",
      apply: "Apply",
      applying: "Applying…",
      confirm: {
        title: {
          public: (name: string) => `Make ${name} public?`,
          private: (name: string) => `Make ${name} private?`,
          follow: (name: string, above: string) => `Let ${name} follow ${above}?`,
        },
        above: {
          owner: (owner: string) => `the setting of ${owner}`,
          installation: "the server's default",
        },
        becomesPrivate:
          "From the next request only administrators, the members a grant gives it to and the tokens that reach it read it. To everyone else, people and agents, it is not there, and it leaves the browse page and the search.",
        becomesPublic:
          "From the next request everyone who reaches this server reads it, without signing in or a token, and it shows on the browse page and in the search.",
        stays: (state: string) => `It stays ${state}: who reads it does not change.`,
        follows: (above: string) => `From now on it follows ${above}.`,
        action: { public: "Make public", private: "Make private", follow: "Follow it" },
      },
      said: {
        public: (name: string) => `${name} is public now.`,
        private: (name: string) => `${name} is private now.`,
        follow: (name: string, above: string) => `${name} follows ${above} now.`,
      },
      owners: {
        title: "Who reads each owner's packs",
        lead: (state: string) =>
          `Make every pack of an owner public or private at once. A pack set apart keeps its own setting; an owner set to nothing follows the server's default, now ${state}, which is set where the server runs.`,
        list: "Owners of this server's packs",
        packs: (count: number) => many(count, "pack", "packs"),
        apart: (count: number) => `${many(count, "pack", "packs")} set apart`,
        set: "Set for this owner",
        fromDefault: "As the server's default",
        change: "Change",
        changeLabel: (owner: string) => `Change who reads the packs of ${owner}`,
        dialog: (owner: string) => `Who reads the packs of ${owner}`,
        dialogLead: "Packs set apart keep their own setting.",
        choices: "Who reads its packs",
        follow: (state: string) => `Follow the server's default (now ${state})`,
        followHint: "They change when the server's default does.",
        publicHint: "Everyone who reaches this server reads its packs, without signing in.",
        privateHint:
          "Only administrators, the members a grant gives them to and the tokens that reach them.",
        confirmTitle: {
          public: (owner: string) => `Make every pack of ${owner} public?`,
          private: (owner: string) => `Make every pack of ${owner} private?`,
          follow: (owner: string) => `Let the packs of ${owner} follow the server's default?`,
        },
        becomesPrivate: (count: number) =>
          `From the next request only administrators, the members a grant gives them to and the tokens that reach them read ${many(count, "pack", "packs")} of it not set apart. To everyone else, people and agents, ${count === 1 ? "it is" : "they are"} not there.`,
        becomesPublic: (count: number) =>
          `From the next request everyone who reaches this server reads ${many(count, "pack", "packs")} of it not set apart, with no sign-in or token.`,
        unchanged:
          "Who reads its packs does not change now; a pack it gets later follows this setting.",
        kept: (count: number) =>
          `${many(count, "pack", "packs")} set apart ${count === 1 ? "keeps its" : "keep their"} own setting.`,
        said: {
          public: (owner: string) => `The packs of ${owner} are public now.`,
          private: (owner: string) => `The packs of ${owner} are private now.`,
          follow: (owner: string) => `The packs of ${owner} follow the server's default now.`,
        },
      },
    },

    pack: {
      back: "All packs",
      openPage: "Open the pack's page",
      indexNow: "Index now",
      indexing: "Asking…",
      queued: "Asked: the worker reads it shortly.",
      alreadyQueued: "It is already waiting to be read.",
      facts: "About this pack",
      lastPublished: "Last published",
      versions: {
        title: "Versions",
        lead: "The tree in place and the ones kept from before, newest first. Putting one back makes it the tree in place; the one it replaces is kept in its turn.",
        current: "In place",
        restore: "Put back",
        restoreLabel: (when: string) => `Put back the version published ${when}`,
        confirmTitle: (address: string) => `Put this version of ${address} back?`,
        confirmBody: (when: string) =>
          `Readers get the tree published ${when} from their next request on. The tree in place now is kept, and can be put back in its turn.`,
        confirm: "Put it back",
        none: "No versions are kept from before.",
      },
      withdraw: {
        title: "Withdraw the pack",
        lead: "Takes the pack off this server: readers find nothing at its address, and it leaves the browse page. The versions kept from before stay.",
        action: "Withdraw the pack",
        confirmTitle: (address: string) => `Withdraw ${address}?`,
        confirmBody:
          "From their next request on, readers find nothing at this address and the pack leaves the browse page. The tree in place now is set aside, not kept as a version; the versions kept from before stay, and one can be put back to serve the pack again.",
        confirm: "Withdraw",
      },
      said: {
        restored: "Put back. Readers get it from their next request on.",
        withdrawn: "Withdrawn. Readers find nothing at this address now.",
      },
      notPublished:
        "This pack wasn't published to this server, so there is nothing to put back or withdraw here.",
      notFound: {
        title: "No such pack",
        body: "This server holds no pack at this address.",
      },
      record: "Its publications",
    },
  },

  record: {
    lead: "What was done through the doors of this server, newest first: by the operator, by administrators and by tokens, sign-ins included, and who was refused.",
    filters: {
      label: "Filter the record",
      kind: "What",
      kinds: {
        all: "Everything",
        account: "People and sign-ins",
        grant: "Packs people reach",
        pack_token: "Tokens",
        pack: "Packs",
        index: "Indexing",
        operator: "Refused at the admin API",
      },
      who: "Who",
      find: "Find a person or a token",
      everyone: "Everyone",
      operator: "The operator",
      nobody: "Someone unknown",
      people: "People",
      tokens: "Tokens",
      from: "From",
      to: "To",
      clear: "Clear filters",
      hint: "The days of the filters are UTC days; the times in the list are in your own time zone.",
    },
    outcomes: { refused: "Refused", failed: "Failed" },
    actions: {
      "operator.refused": "Refused at the admin API",
      "list_entry.added": "Added to a list",
      "list_entry.removed": "Removed from a list",
      "purge.done": "Purged a repository",
      "showcase_entry.written": "Wrote a showcase entry",
      "showcase_entry.removed": "Removed a showcase entry",
      "organization.written": "Wrote an organization",
      "organization.removed": "Removed an organization",
      "media.uploaded": "Uploaded a picture or a clip",
      "media.removed": "Removed a picture or a clip",
      "image.written": "Set the picture of an address",
      "image.removed": "Removed the picture of an address",
      "legal_document.written": "Wrote a legal page",
      "legal_document.removed": "Removed a legal page",
      "pack_token.made": "Made a token",
      "pack_token.ended": "Disconnected a token",
      "pack.published": "Published a pack",
      "pack.restored": "Put a version back",
      "pack.withdrawn": "Withdrew a pack",
      "pack.visibility_set": "Set who reads packs",
      "account.signed_in": "Signed in",
      "account.sign_in_refused": "Sign-in refused",
      "account.password_changed": "Chose a password",
      "account.made": "Added a person",
      "account.changed": "Changed a person",
      "account.password_reset": "Reset a password",
      "account.disabled": "Disabled an account",
      "account.enabled": "Enabled an account",
      "grant.made": "Gave packs to reach",
      "grant.removed": "Took back packs to reach",
      "index.requested": "Asked for indexing",
      "vectors.imported": "Imported vectors",
      "operation.unnamed": "An operation without a name",
    } as Record<string, string>,
    sentence,
    goneToken: (id: string) => `A token no longer here · ${id}`,
    more: "Show older",
    none: {
      title: "Nothing recorded",
      body: "Nothing was recorded yet.",
      filtered: "Nothing matches these filters.",
    },
    unavailable: {
      title: "This server keeps no record",
      body: "Nothing done here is recorded on this server.",
    },
  },
};

export type ManageMessages = typeof manageEn;
