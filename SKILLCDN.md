---
name: SkillCDN Docs
description: "Turn any git repository into an MCP server. SkillCDN's documentation: how to write a pack agents read well, addresses, MCP tools, REST API, the skillcdn command, self-hosting, architecture and every decision. Ask here about SkillCDN itself."
start: docs/README.md
documents:
  - docs
  - deploy
  - packages/cli
  - packages/core
  - packages/indexer
  - packages/inference
  - packages/reader
  - packages/client
  - packages/serve
  - packages/brand
  - apps/web
  - apps/server
exclude:
  - deploy/AGENTS.md
  - packages/cli/AGENTS.md
  - packages/cli/package.json
  - packages/cli/src
  - packages/cli/tsconfig.build.json
  - packages/cli/tsconfig.json
  - packages/cli/vitest.config.ts
  - packages/core/AGENTS.md
  - packages/core/package.json
  - packages/core/src
  - packages/core/tsconfig.build.json
  - packages/core/tsconfig.json
  - packages/indexer/AGENTS.md
  - packages/indexer/package.json
  - packages/indexer/src
  - packages/indexer/tsconfig.build.json
  - packages/indexer/tsconfig.json
  - packages/inference/AGENTS.md
  - packages/inference/fixtures
  - packages/inference/package.json
  - packages/inference/src
  - packages/inference/tsconfig.build.json
  - packages/inference/tsconfig.json
  - packages/reader/AGENTS.md
  - packages/reader/package.json
  - packages/reader/src
  - packages/reader/tsconfig.build.json
  - packages/reader/tsconfig.json
  - packages/client/AGENTS.md
  - packages/client/package.json
  - packages/client/src
  - packages/client/tsconfig.build.json
  - packages/client/tsconfig.json
  - packages/serve/AGENTS.md
  - packages/serve/package.json
  - packages/serve/src
  - packages/serve/tsconfig.build.json
  - packages/serve/tsconfig.json
  - packages/brand/brand.test.ts
  - packages/brand/package.json
  - packages/brand/scripts
  - packages/brand/tsconfig.json
  - apps/web/AGENTS.md
  - apps/web/bin
  - apps/web/connect-guide.md
  - apps/web/dev
  - apps/web/direction.md
  - apps/web/examples
  - apps/web/gotchas.md
  - apps/web/index.html
  - apps/web/package.json
  - apps/web/public
  - apps/web/scripts
  - apps/web/src
  - apps/web/tsconfig.json
  - apps/web/tsconfig.node.json
  - apps/web/tsconfig.types.json
  - apps/web/vite.config.ts
  - apps/server/AGENTS.md
  - apps/server/fixtures
  - apps/server/gotchas.md
  - apps/server/package.json
  - apps/server/src
  - apps/server/tsconfig.build.json
  - apps/server/tsconfig.json
  - apps/server/vitest.config.ts
language: en
translations:
  ko:
    name: SkillCDN 문서
    description: "어떤 git 저장소든 MCP 서버로 만드는 SkillCDN의 공식 문서 팩입니다. 에이전트가 잘 읽는 팩을 쓰는 법부터 주소, MCP 도구, REST API, skillcdn 명령, 자체 호스팅, 아키텍처, 그리고 모든 결정의 이유까지 담았습니다. SkillCDN 자체에 관한 질문은 여기에서 답을 찾으세요."
---
# Reading this pack

The pack is SkillCDN's documentation: `docs/`, where `docs/README.md` says what each file is for, the self-hosting guide `deploy/README.md`, and of every published package its `README.md`, which says what the package is for and how it is used, and its `CHANGELOG.md`:
`packages/cli`, whose README is the reference of the `skillcdn` command, `packages/core`, `indexer`, `inference`, `reader`, `client`, `serve` and `brand`, and `apps/web`.
`apps/server` is the image: its `CHANGELOG.md` says what each release changed for whoever runs an installation.
The guides say how a pack is written and used, the specifications say what SkillCDN reads and serves today, and the decisions in `docs/adr/`, a page for each area, say why.
For how something behaves now, quote the specification: a decision says what was chosen and why, not the behavior in detail.
A changelog says what changed and in which version, and the packages share one version; for how something behaves now, quote the specification, never a changelog.
