# Gotchas of the repository

Part of the working agreement ([`AGENTS.md`](../../AGENTS.md)): what was learned the hard way about the toolchain, the registry and the checks.
Read it when a tool fails here as nothing in the code explains, and add what you learn the same way; a gotcha of one workspace goes with that workspace's rules.

- A system Node.js older than 24 is fine for pnpm scripts, which run on the pinned runtime, but `npm` and `npx` inside this repo refuse to run (`EBADDEVENGINES`).
  Use pnpm.
- The anonymous GitHub API allows 60 requests per hour per IP address, and a local `api` shares that with everything else you do.
  Put a token without scopes in `.env` as `GITHUB_TOKEN`, and never in a test or a fixture.
- If a tool writes source files for you, check what became of escape sequences (a backslash followed by `u` and a code point, or by `0`): some tools decode them on the way, and an invisible character in a source file is exactly what the text-safety checks exist to catch.
  In tests, build such characters with `String.fromCodePoint`.
- The secret scan of CI (gitleaks, over the whole history) takes a constant whose name says token, key, secret or password and whose value is long and varied for a real one, in a test as anywhere: a `PUBLISH_TOKEN` of the prefix and thirty-two different characters failed it, and so did that line quoted here.
  `pnpm check` does not run the scan, so only the push shows it.
  Write a made-up credential from one repeated character (`` `scdn_pub_${"p".repeat(32)}` ``) or build it from parts.
  A finding stays in the history after the line is mended: name its fingerprint in `.gitleaksignore`, with a line that says what it is.
  The scan as CI runs it, before a push: `docker run --rm -v "<checkout>:/repo:ro" ghcr.io/gitleaks/gitleaks:v<the version in ci.yml> git /repo --redact --no-banner -v --log-opts="origin/main..HEAD"`.
- Turborepo adds a block of its own to `AGENTS.md` whenever it finds that an AI agent is running it, and a commit made after `pnpm check` then carries it into this agreement.
  `"agentGuidance": false` in `turbo.json` turns that off; keep it off.
  The documentation of the installed version is in the `turbo` package, under `docs/`.
- pnpm older than 12.4 is rejected (`ERR_PNPM_UNSUPPORTED_ENGINE`): older versions ignore the version pin and the supply-chain settings.
  Upgrade with `npm install -g pnpm@latest`; inside the repo pnpm then switches to the exact version in `packageManager`.
- Right after a publish the registry shows a placeholder version `0.0.0-stage` (`stub: true`) and makes the real version `latest` a minute or three later; `pnpm stage list` stays empty, since nothing was staged.
  An `npm install` that answers `notarget` in that window has cached the stub-only document: `--prefer-online` asks again.
  The registry answers a run whose trusted publisher does not match with `404 Not Found` on the publish, and one whose publisher lacks the `publish` action with `403`; the job logs are readable only when signed in.
- A pack that stops between `prepack` and `postpack` (a failed step, a killed process, a machine that went down) leaves what `prepack` wrote: `LICENSE`, `NOTICE` and `docs/` in a library package, and in `apps/web` the license files, `documentation/` and `types/`.
  Git ignores all of it, so `git status` shows a clean checkout; `git status --ignored` names them.
  It also leaves the package's README and changelog with their links at the tag of the release (`scripts/pack-links.mjs`), which git shows as changed and `pnpm check` fails on.
  The next pack writes them again, but until then whatever reads the working tree reads them: `skillcdn check .` counts them as documents of the repository's own pack and fails on their links.
  Take them out, and the tag with them, by running the package's `postpack`: `pnpm --filter <package> run postpack`. pnpm also writes and removes empty `_tmp_<pid>_<hex>` files in a package's directory while it works there (a script, a pack, a deploy); one that outlived a crash is safe to delete.
- `tsc -b` never removes the output of a source file that is gone, and turbo's cache keeps `dist/` as it found it, so a `dist/` restored from the cache can hold a module deleted long ago, and a pack made there carries it.
  The release workflow builds a clean checkout.
  Before packing or publishing by hand: `pnpm clean`, then `pnpm turbo run build --force`.
- A corepack shim from Node.js 22 cannot start pnpm 12 (`Cannot find module .../bin/pnpm.cjs`: pnpm 12 ships `bin/pnpm.mjs`).
  Upgrade corepack (`npm install -g corepack`) or install pnpm globally as above; until then `node "$LOCALAPPDATA/node/corepack/v1/pnpm/12.4.2/bin/pnpm.mjs"` (Windows) runs the downloaded pnpm directly.
