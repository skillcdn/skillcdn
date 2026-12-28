# Third-party notices

What ships inside the image or the web build under a license of its own, beyond the npm packages, whose licenses travel with them in `node_modules`.
Every entry here is bundled on purpose: an installation may have no internet, and the pages allow no foreign source, so a font or an asset can only reach a visitor from the image itself.
The rules for adding one are in [`docs/agreement/code.md`](docs/agreement/code.md#dependencies).

## Pretendard

The typeface that draws Hangul in the web UI (`apps/web`), shipped as unmodified subset font files in the web build; two of its unmodified static faces (`Pretendard-Regular.ttf`, `Pretendard-Bold.ttf`) ship in the web build's `fonts/` as well, for the server to set the social previews of addresses in ([ADR-0032](docs/adr/web.md)).

- Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard), with Reserved Font Name "Pretendard".
  Its license file also carries the notices of the fonts it is derived from: Adobe (Reserved Font Name "Source"), The Inter Project Authors ("Inter") and The M+ FONTS Project Authors ("M PLUS 1").
- License: SIL Open Font License, Version 1.1 (`OFL-1.1`).
  The full text with every copyright notice ships with the fonts as `licenses/pretendard.txt` in the web build ([`apps/web/public/licenses/pretendard.txt`](apps/web/public/licenses/pretendard.txt)), and the font files carry it in their metadata as well.
- What the license asks of us: the font files stay unmodified, so the Reserved Font Names may be kept; they are never sold or distributed on their own, only as part of the software; the notice stays with them.
  Nothing in it applies to the pages set in the font or to the rest of this repository.

## Lobe Icons

The OpenAI, Claude, Cursor, Codex and Gemini marks in `apps/web/public/clients/` identify the clients supported by the connection guide.
The GitHub mark in `apps/web/public/hosts/` stands on the button that signs people in through GitHub.

- Source: [Lobe Icons](https://github.com/lobehub/lobe-icons/tree/2e76c48721e91b9aaa40803a0fa2eb8aca7399c4/packages/static-svg/icons), snapshot `2e76c48721e91b9aaa40803a0fa2eb8aca7399c4`.
  Claude and Gemini use the color variants (`claude-color.svg`, `gemini-color.svg`).
  The files are byte for byte as the source ships them; the pages show them as images, so nothing in them meets the content security policy.
  The GitHub mark is shown as a mask, which keeps its shape as shipped and draws it in the colour of the button's label, white.
- Copyright (c) 2023 LobeHub.
  License: MIT; the complete notice ships as [`licenses/lobe-icons.txt`](apps/web/public/licenses/lobe-icons.txt).
- Product names and marks belong to their respective owners.
  Their use identifies interoperability and does not imply endorsement.

## Simple Icons

The Discord mark in `apps/web/public/hosts/` stands on the links that lead into a Discord server, to say so.

- Source: [Simple Icons](https://github.com/simple-icons/simple-icons/tree/16.42.0/icons), version 16.42.0.
  The file is byte for byte as the source ships it, and the pages show it as a mask, in the colour of the link's label.
- License: CC0 1.0 Universal (`CC0-1.0`), which asks for no notice.
- The mark belongs to Discord Inc.
  Its use says where a link leads and does not imply endorsement.

## Devicon

The VS Code mark in `apps/web/public/clients/vscode.svg`.

- Source: [Devicon, vscode-original.svg](https://github.com/devicons/devicon/blob/65476530e1afea9b1f850efb1cc0efec19ee0ef0/icons/vscode/vscode-original.svg), as of commit `65476530e1afea9b1f850efb1cc0efec19ee0ef0`, retrieved September 26, 2026, unmodified.
- Copyright (c) 2015 konpa.
  License: MIT; the complete notice ships as [`licenses/devicon.txt`](apps/web/public/licenses/devicon.txt).
- The mark identifies the supported client; trademark rights remain with its owner.

## npm packages in the web build

The pages bundle npm packages, each under its own permissive license.
The build writes the licenses and notices of the packages it bundled to `licenses/npm.txt` in the web build (`apps/web/dev/licenses.ts`), served next to the pages at `/licenses/npm.txt`, wherever the pages are built,
the published `@skillcdn/web` package in an installation's own directory included, and `pnpm check` refuses a production dependency whose license is not on the allowlist (`scripts/check-licenses.mjs`).
The server's own dependencies travel with it in `node_modules`, licenses included.
