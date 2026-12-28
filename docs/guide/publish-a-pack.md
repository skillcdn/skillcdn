# Publish a pack to an installation

An installation without a git host, on one machine or in a closed network, serves its packs from a directory of its own, and takes a finished pack over its REST API where its operator turned that on.
Publishing is there what a push is elsewhere: the pack is checked, put in place whole, and served under `local/<owner>/<name>` from the next request on.
This page is for whoever publishes, a person or the agent that works for one, and its last section for the operator who lets them; the contract is [the REST API's](../specs/rest.md#publishing-to-the-directory), and what an installation sets up is in [self-hosting](../../deploy/README.md#publishing-to-the-directory).

## Before you start

- **The origin of the installation**, as you reach it: `https://skills.example.com` on this page.
- **The address of the pack**, `local/<owner>/<name>`: two names of letters, digits, `.`, `_` and `-`.
  The operator says which you may publish at.
- **A token made to publish there.**
  Where the installation keeps accounts of its own and you were granted publishing at the address, the command gets one with your account, below.
  Otherwise the operator, or an administrator on the installation's pages, gives you one, once.
  It begins `scdn_pub_` and reaches one pack, every pack of one owner, or the whole directory.
  Keep it as you keep a password: in the environment your agent runs in, or in the command's own store.
  Never in a pack, a script or an argument.
- **The `skillcdn` command**: `npm install -g @skillcdn/cli`, or `npx @skillcdn/cli@latest` in place of `skillcdn` in the lines below.
  Both need a registry: a network without internet takes the command in as a folder installed where there is one, which runs with Node.js 24 or newer ([how](../../deploy/README.md#an-installation-without-internet)).
  A machine without the command publishes with [one line of `tar` and `curl`](#in-one-line-without-the-command).

## Make the pack, and check it

A pack is a directory in the SkillCDN Format: a manifest, skills, documents, or all three ([writing a pack](write-a-repository.md), [its skills](write-skills.md), [its documents](write-documents.md)).
Where no page is at hand, `skillcdn help pack` says what a pack is made of.
Read it as the installation will:

```sh
skillcdn check ./handbook
```

It prints what an agent would get, a diagnostic for everything that would not be served as you meant it, why each file it does not serve is not, and a note for a document an agent will find badly, one without a heading or a title.
A pack with a diagnostic is not published, by the command or by the installation, and neither is a directory that holds no pack, no `SKILLCDN.md` at its root, no skill and no document: `check` fails on both, so mend what it names first.
A note fails nothing.

## Connect with your account

Where you sign in to the installation with an email and a password, and an administrator granted you publishing at the address, the command connects with a code you approve, and no token passes through your hands ([ADR-0179](../adr/installation.md)):

```sh
skillcdn login --url https://skills.example.com local/acme/handbook --publish
```

It prints the address of a page and a code.
Open the page, sign in, check that it shows the same code, and approve: the page names the packs and says that the command will publish there.
The page also asks what to call the token and how long it lasts, the command and your machine and 90 days unless you say otherwise, or no end.
The command keeps the token, and `publish`, `pull` and `versions` take it from then on, with `--url` or `SKILLCDN_URL`.
`local/acme` asks for every pack of that owner.
Where your grants do not cover what the command asks for, the page says so and offers nothing to approve: an administrator decides what you are granted.

The token is your account's: your account page lists it under "Tokens for agents", where you end it, and it stops when your grant does.
The same section makes a token by hand, for an agent that runs where the command cannot open a page, within what you are granted.

## Publish it

Say where and with what, once, in the environment, or [connect with your account](#connect-with-your-account) and leave the token out:

```sh
export SKILLCDN_URL=https://skills.example.com
read -rs SKILLCDN_TOKEN && export SKILLCDN_TOKEN    # paste the token: it is not shown, and not in the shell's history
skillcdn publish ./handbook local/acme/handbook --wait
```

```
Published local/acme/handbook at https://skills.example.com: commit 61615fad…, 4 files, 502 bytes, version 20261213T071306778Z-f8989c9e.
The first tree in place: nothing was there before it, so every file is added:
  rule files added: SKILLCDN.md
  other files added: docs/README.md, docs/berths.md, docs/tides.md
It is served. Read it: skillcdn skills local/acme/handbook
```

The command checks the directory, sends every file a reader of it reads as one archive (`.git` and `node_modules` stay behind), and the installation checks it again before anything changes: it is put in place whole, or refused with what is wrong and nothing changed.
`--wait` returns when the new commit is the one served, which takes seconds.
Read what it says changes for agents: the rule files, skills and scripts of a pack are what the agents that read it act on, and the other files follow them, twenty by name and the rest counted, so that you see what you sent arrive.

Two other ways to hand the token over, where the environment is not the place:

- `skillcdn login --url https://skills.example.com --token-stdin` reads it from standard input and keeps it for that installation; `publish`, `pull` and `versions` then take `--url`, or `SKILLCDN_URL`, and no token.
- `--token-stdin` with `--url` on the command itself reads it for that one run.

| The command says | What to do |
|---|---|
| `Not published:` with diagnostics | Mend what `skillcdn check` names in the directory. Nothing was sent. |
| `Not published:` *holds no pack* | The directory has no `SKILLCDN.md` at its root, no skill and no document: `skillcdn check` says why each file is not served, and `skillcdn help pack` what a pack is made of. Nothing was sent. |
| `publish.archive_refused`, `publish.check_failed` or `publish.no_pack` | The installation refused what arrived, entry by entry: a file over its sizes, a link, a name not every file system holds. Nothing changed there. |
| `auth.invalid_token` | The token does not reach this address, only reads, or has ended; or its account may no longer publish there; or it is the installation's admin token, which publishes nothing. Ask the operator or an administrator; the answer is the same whether or not a pack is there. |
| `takes no published packs` | Publishing is not turned on at that origin, or the installation runs a version without it. Ask the operator. |
| `publish.in_progress` | Someone else is publishing this pack right now. Run it again. |
| `publish.name_taken` | The installation holds something else under these names: a pack whose name differs from yours only by the case of a letter, where its file system does not tell that apart, or something that is no pack. Nothing changed there. Publish under the name that pack has, or under another. |
| `request.limited`, *Too many requests. Try again in N seconds.* | The installation takes only so many requests to publish, read back and pull from one address in a time, whatever token they carry. Wait as long as it says; where several agents publish from one address, ask the operator to raise the count. |

## See it served

```sh
skillcdn skills local/acme/handbook
skillcdn find local/acme/handbook when the east quay closes
```

An agent connects to it as to any pack: `https://skills.example.com/local/acme/handbook` is its MCP server ([using a pack](use-skills.md)).
Where the pack is private, the token that publishes also reads; an agent that only reads gets a token of its own from the operator, or from your account page, or with `skillcdn login --url https://skills.example.com local/acme/handbook` without `--publish`.

## Change it later

A publish replaces the whole pack: what is not in the directory is no longer in the pack.
Publish again from the directory you have, or, when you have none or someone else published since, fetch what is in place first:

```sh
skillcdn pull local/acme/handbook ./handbook    # into a directory that is empty or not there
# change the files
skillcdn check ./handbook
skillcdn publish ./handbook local/acme/handbook --wait
```

Publishing what is in place changes nothing and says so.
`skillcdn versions local/acme/handbook` lists the tree in place and the ones the installation keeps from before; the operator can put one back, and so can an administrator of an installation that keeps accounts, on its pages.

## In one line, without the command

The route takes a tar archive of the directory, compressed with gzip or not:

```sh
tar -C ./handbook -cf - . | curl -sS -T - -H "Authorization: Bearer $SKILLCDN_TOKEN" \
  https://skills.example.com/api/v1/packs/local/acme/handbook
```

The answer is JSON: `outcome`, the `commit`, and `changes`, what changed for agents.
A refusal is `422` with `failures`, each a path, a code and a sentence, and nothing changed.
`GET` on the same path shows the pack and its versions, and `GET …/archive` sends the tree in place back as such an archive ([the routes](../specs/rest.md#publishing-to-the-directory)).

## For the operator

- **Turn it on.**
  With the compose bundle, `./install.sh --publish`; otherwise `PACKS_PUBLISH=on` beside `PACKS_DIR`, with the directory writable by the `api` role ([self-hosting](../../deploy/README.md#publishing-to-the-directory)).
- **Make a token per author's agent, with the narrowest reach that does its work.**
  Whoever publishes a pack decides what the agents that read it take as instructions:

  ```sh
  read -rs SKILLCDN_ADMIN_TOKEN && export SKILLCDN_ADMIN_TOKEN    # the installation's ADMIN_TOKEN, pasted and not shown
  skillcdn admin tokens new local/acme/handbook --label "the handbook's author" --may publish --days 90 \
    --url http://127.0.0.1:11187
  ```

  The token is printed once.
  `local/acme` reaches every pack of that owner, those not there yet included, and `local` the whole directory.
  `skillcdn admin tokens` lists them without the tokens themselves, each with the account that made it, and `skillcdn admin tokens end <id>` ends one at once.
- **Or grant an author's account publishing**, where the installation keeps accounts of its own, and let them connect with a code ([ADR-0178](../adr/installation.md)):

  ```sh
  curl -X POST -H "Authorization: Bearer $SKILLCDN_ADMIN_TOKEN" -H 'content-type: application/json' \
    -d '{"address":"/local/acme/handbook","may":"publish"}' \
    http://127.0.0.1:11187/admin/v1/accounts/<id>/grants
  ```

  Every token the account makes, or a command is handed for it, is never more than the account is now: take the grant away, or give it again with `"may":"read"`, and those tokens stop publishing at the next request.
  An administrator does the same signed in, on the pages under `/manage`.
- **Every `skillcdn admin` line takes the address of the admin API as `--url`**, as that one does, for everything it does.
  With the compose bundle that is `http://127.0.0.1:11187`, asked from a shell on the host: the bundle gives the admin API a port of its own (`ADMIN_PORT`) and publishes it to the host alone, where `SKILLCDN_ADMIN_PORT` moves it.
  An installation without `ADMIN_PORT` answers it at the server's own address.
  The admin token is taken there and nowhere else: it publishes nothing, so to publish a pack yourself, make a token that may, `local` for one that publishes anywhere, and publish with it as an author does.
- **Read the record.**
  `skillcdn admin publications` lists who published what, from where, and which rule files, skills and scripts it changed, newest first, and for one pack when you name its address; `skillcdn admin packs` lists the packs of the directory with their commits and versions.
- **Go back.**
  `skillcdn admin versions local/acme/handbook` lists the tree in place and the ones kept from before; `skillcdn admin restore local/acme/handbook <version>` puts one of them back in place; `skillcdn admin withdraw local/acme/handbook` takes the pack out, so that its address is nothing from then on.
  Putting back and withdrawing are yours, through the admin API, and an administrator's where the installation keeps accounts, on its pages ([people of the installation](../../deploy/README.md#people-of-the-installation)): a token that publishes does neither, and each is written to the installation's audit record ([the admin API](../../deploy/README.md#the-audit-record)).
- **Or from the pages.**
  Where the installation keeps accounts of its own, an administrator signed in makes and disconnects pack tokens, reads the record of publications, puts a version back and withdraws a pack under `/manage`, with no admin token.
