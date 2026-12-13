// The words of the pages of an installation's administrators (ADR-0175). They are not in the
// packs every page loads: only the part of the bundle that holds those pages imports them, so
// that a visitor who never opens the pages loads none of this.

/** A day and a time of it, in the reader's own time zone: the pages are drawn in the browser alone. */
const dayTime = (iso: string): string =>
  new Date(iso).toLocaleString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** A day as people write one. */
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });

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

export const manageEn = {
  metaTitle: "Manage this server | SkillCDN",
  title: "Manage this server",
  navigation: "Sections of managing this server",
  sections: { people: "People", tokens: "Tokens", packs: "Packs", record: "Record" },
  dayTime,
  day,
  size,
  /** Above what the server refused: its sentence, or ours where we know the code. */
  failed: "That didn't go through",
  cancel: "Cancel",
  done: "Done",
  /** What a token or a grant reaches, in words. */
  reach: {
    all: "Every pack",
    owner: (owner: string) => `Every pack of ${owner}`,
    pack: (owner: string, name: string) => `${owner}/${name}`,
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
    "token.limit": "The server holds as many tokens as it may. End one first.",
    "token.not_a_pack":
      "A token reaches /local, /local/<owner> or /local/<owner>/<name>, and nothing else.",
    "publish.in_progress":
      "Something else is being done to this pack right now. Try again once it has ended.",
    "publish.not_found": "There is no such pack, or no such version of it.",
    "publish.busy": "The server is busy with other uploads. Try again shortly.",
    "embeddings.unavailable": "The server can't ask for indexing right now. Try again later.",
  } as Record<string, string>,

  people: {
    lead: "Everyone who signs in to this server. An administrator manages everything on these pages and reads every pack; a member reads only the packs given to them.",
    add: "Add a person",
    form: {
      title: "Add a person",
      email: "Email",
      emailHint: "What they sign in with. It can't be changed later.",
      name: "Name",
      nameHint: "Optional: how they're shown on these pages.",
      role: "Role",
      roles: { admin: "Administrator", member: "Member" },
      roleHints: {
        admin: "Manages people, tokens and packs here, and reads every pack.",
        member: "Reads only the packs given below.",
      },
      reads: "Packs they read",
      readsHint:
        "Choose from the packs of this server, or type an address: /local for every pack, /local/<owner> for the packs of an owner, /local/<owner>/<name> for one.",
      typed: "Or type an address",
      adminReadsAll: "An administrator reads every pack: there is nothing to choose.",
      submit: "Add the person",
      submitting: "Adding…",
    },
    made: {
      title: (email: string) => `${email} can sign in now`,
      body: "Hand them this one-time password. It is shown only now and never again; at their first sign-in they choose their own.",
      password: "One-time password",
    },
    table: { person: "Person", role: "Role", state: "State", reads: "Reads", actions: "Actions" },
    you: "You",
    noName: "No name",
    state: {
      enabled: "Enabled",
      disabled: "Disabled",
      waiting: "Hasn't chosen a password yet",
    },
    reads: {
      admin: "Every pack, as an administrator",
      none: "Nothing yet",
    },
    self: "Your own password is changed on your account page:",
    lastAdmin:
      "The last enabled administrator can't be disabled or made a member. Make another administrator first.",
    change: {
      action: "Change",
      label: (who: string) => `Change ${who}`,
      title: (who: string) => `Change ${who}`,
      close: "Close",
      name: "Name",
      nameHint: "Leave it empty for no name.",
      saveName: "Save the name",
      role: "Role",
      saveRole: "Change the role",
      reads: "Packs they read",
      readsAdmin:
        "An administrator reads every pack. What is given here counts again once they are a member.",
      remove: "Remove",
      removeLabel: (reach: string) => `Stop them reading ${reach}`,
      give: "Give",
      choose: "Choose packs",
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
      body: "Add the first person above.",
    },
  },

  tokens: {
    lead: "A token lets an agent read or publish packs of this server without anyone signing in. Whoever holds one can do what it allows, so hand it over as you would a password.",
    form: {
      title: "Make a token",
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
      lifetime: (days: number) => `In ${days} days`,
      never: "Never",
      submit: "Make the token",
      submitting: "Making…",
    },
    made: {
      title: "Copy the token now",
      body: "It is shown only now and never again. Whoever holds it can do what it allows until it ends or you end it.",
      token: "Token",
      give: "What the agent is given",
      publish: "To publish, in the agent's environment",
      publishHint: "Put the folder of the pack and its address in place of the ones in this line.",
      read: "To read, the header its MCP client sends",
      server: "The pack's MCP server",
    },
    list: "Tokens of this server",
    table: {
      label: "Label",
      reach: "Reaches",
      may: "May",
      madeBy: "Made by",
      made: "Made",
      lastUsed: "Last used",
      ends: "Ends",
      actions: "Actions",
    },
    madeBy: { operator: "The operator", unknown: "An account" },
    neverUsed: "Never",
    noEnd: "Never",
    end: {
      action: "End",
      label: (label: string) => `End the token ${label}`,
      title: (label: string) => `End the token "${label}"?`,
      body: "An agent that holds it is refused from its next request on. This can't be undone: make a new token if one is needed again.",
      confirm: "End the token",
    },
    said: {
      made: "Made the token.",
      ended: (label: string) => `Ended the token ${label}.`,
    },
    none: {
      title: "No tokens",
      body: "Make one above for an agent that has no one to sign in.",
    },
    unavailable: {
      title: "This server makes no tokens",
      body: "Its packs are read without a token and nothing is published to it, so a token would open nothing.",
    },
  },

  packs: {
    lead: "The packs of this server: the commit served, when it was published and by whom, and how far it is indexed.",
    table: {
      pack: "Pack",
      commit: "Commit",
      files: "Files",
      published: "Last published",
      index: "Index",
    },
    files: (files: number, bytes: string) =>
      `${files === 1 ? "1 file" : `${files} files`}, ${bytes}`,
    noCommit: "Not read yet",
    unknown: "Not known",
    publishedBy: (when: string, who: string) => `${when}, by ${who}`,
    notPublished: "Not published here",
    by: {
      operator: "the operator",
      token: (label: string) => `the token ${label}`,
      account: (email: string) => email,
    },
    index: {
      pending: "Waiting",
      indexing: "Indexing",
      ready: "Indexed",
      failed: "Failed",
      none: "Not indexed",
    },
    truncated: "Only the first packs are listed.",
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
      table: {
        when: "When",
        pack: "Pack",
        what: "What",
        by: "By",
        from: "From",
        result: "Result",
      },
      actions: { publish: "Publish", restore: "Put back", withdraw: "Withdraw" },
      outcomes: {
        published: "Published",
        unchanged: "Unchanged",
        restored: "Put back",
        withdrawn: "Withdrawn",
        refused: "Refused",
      },
      refusedBecause: (code: string) => `Refused: ${code}`,
      nowhere: "Not known",
      more: "Show older",
      none: {
        title: "Nothing published yet",
        body: "Each publish, put-back and withdrawal shows here.",
      },
    },
    pack: {
      back: "All packs",
      openPage: "Open the pack's page",
      indexNow: "Index now",
      indexing: "Asking…",
      queued: "Asked: the worker reads it shortly.",
      alreadyQueued: "It is already waiting to be read.",
      versions: {
        title: "Versions",
        lead: "The tree in place and the ones kept from before, newest first. Putting one back makes it the tree in place; the one it replaces is kept in its turn.",
        current: "In place",
        published: (when: string) => `Published ${when}`,
        restore: "Put back",
        restoreLabel: (when: string) => `Put back the version published ${when}`,
        confirmTitle: (address: string) => `Put this version of ${address} back?`,
        confirmBody: (when: string) =>
          `Readers get the tree published ${when} from their next request on. The tree in place now is kept, and can be put back in its turn.`,
        confirm: "Put it back",
        none: "No versions are kept from before.",
      },
      withdraw: {
        title: "Withdraw",
        lead: "Takes the pack off this server: readers find nothing at its address, and it leaves the browse page.",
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
      what: "What",
      kinds: {
        all: "Everything",
        account: "People and sign-ins",
        grant: "Packs people read",
        pack_token: "Tokens",
        pack: "Packs",
        index: "Indexing",
        operator: "Refused at the admin API",
      },
      from: "From",
      to: "To",
      show: "Show",
      clear: "Clear",
      hint: "Days are counted in UTC.",
    },
    table: {
      when: "When",
      who: "Who",
      what: "What",
      on: "On",
      from: "From",
      outcome: "Outcome",
    },
    actors: {
      operator: "The operator",
      nobody: "Not known",
      token: (label: string) => `Token ${label}`,
      account: (label: string) => label,
    },
    outcomes: { done: "Done", refused: "Refused", failed: "Failed" },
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
      "pack_token.ended": "Ended a token",
      "pack.restored": "Put a version back",
      "pack.withdrawn": "Withdrew a pack",
      "account.signed_in": "Signed in",
      "account.sign_in_refused": "Sign-in refused",
      "account.password_changed": "Chose a password",
      "account.made": "Added a person",
      "account.changed": "Changed a person",
      "account.password_reset": "Reset a password",
      "account.disabled": "Disabled an account",
      "account.enabled": "Enabled an account",
      "grant.made": "Gave packs to read",
      "grant.removed": "Took back packs to read",
      "index.requested": "Asked for indexing",
      "vectors.imported": "Imported vectors",
      "operation.unnamed": "An operation without a name",
    } as Record<string, string>,
    nowhere: "Not known",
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
