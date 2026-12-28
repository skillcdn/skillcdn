## What and why

<!-- One or two sentences. Link the issue or roadmap item. -->

## Checklist

- [ ] `pnpm check` passes locally
- [ ] Tests cover the change (or it is docs/config only)
- [ ] Docs updated per the table in `docs/agreement/docs.md` (specs, architecture, `.env.example`, roadmap, package README)
- [ ] No secrets, account identifiers, internal hostnames, pricing or production tuning values in the diff
- [ ] Database change leaves the releases of this minor and of the one before working (expand, then contract)
- [ ] What a release keeps (`docs/specs/stability.md`) is unchanged, or the change is additive and its record under `surface/` is rewritten, or an earlier release announced it as `Deprecated:`
- [ ] A changeset says the change to whoever installs it, where a published package or what an operator sees changed

<!-- Delete lines that do not apply. -->
