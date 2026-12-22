# ADR-0193: The code is under the Apache License 2.0, and what was released before may be used under it too

- Status: Accepted
- Date: 2026-12-21
- Supersedes the license of [ADR-0001](0001-license-and-trademarks.md) (FSL-1.1-ALv2), and what its consequences say of it. Its trademark policy, its contributor terms and its clause that a directory may carry a license of its own stand
- Amends point 5 of [ADR-0046](0046-packages-are-published-to-npm-through-trusted-publishing.md): the license a package carries is `LICENSE`, with `NOTICE`

## Context

ADR-0001 put the code under the Functional Source License: any use but a competing one, and the Apache License 2.0 two years after each release. Since then the project has set out to be a standard: a format any reader may implement, packages others build on, an image anyone runs. The one restriction of that license stands in the way of that in three places.

- **Inside another product.** The restriction keeps a company from putting SkillCDN inside a product or a service of its own wherever that could count as competing. Whether it could is a question each adopter has to take to a lawyer, and a standard is what one adopts without asking.
- **What is built on the packages.** The reference console is a repository of its own under MIT ([ADR-0047](0047-the-console-is-a-separate-repository-built-on-the-published-packages.md)) and depends on the core packages. The restriction follows whoever takes the console, whatever the console's own license says.
- **An organization's list of open-source software.** An organization that adopts software writes its license into a list, as one identifier its policy already knows. This license was none of them, and the git host did not recognize it, so the repository showed no license at all.

Every version under the old license becomes Apache 2.0 by its own terms, two years after its release.

## Decision

1. **The code is licensed under the Apache License, Version 2.0, unmodified, from the next release on**: this repository, the packages published from it and the image of a release. `LICENSE` at the root is the text as the license's steward publishes it, byte for byte, so that the git host and every scanner recognize it, and `NOTICE` beside it names the work and its copyright. Both go into every published package and into the image, every `license` field says `Apache-2.0`, and so does the image's label.
2. **Apache 2.0 and not a shorter permissive license.** It grants the patents of a contributor in words and ends that grant for whoever sues over the work, and it is the license every earlier version was to become: the change brings that date forward and introduces no third set of terms.
3. **What was released before may be used under Apache 2.0 as well.** KDX Labs Corp., the licensor, makes the future grant of every version released under the old license effective now: versions 0.7.1 and earlier, as packages, as images and as the source they were built from. An installation does not have to upgrade to have the same terms. The section on the license of the root `README.md` says so, and is the one place that does: the rest link to it.
4. **The names and the logos stay under the trademark policy.** Apache 2.0 licenses no trademark (its section 6); `TRADEMARKS.md` says what may be done with them, unchanged, and `@skillcdn/brand` stays under that policy alone ([ADR-0048](0048-the-brand-files-are-a-package-of-their-own-under-the-trademark-policy.md)).
5. **The contributor terms stay** (`CONTRIBUTING.md`): a contributor keeps the copyright and lets KDX Labs license the contribution to others under any terms. That is what let the license change for everything at once, and what keeps the project licensed as one whole.
6. **We say open source.** "Source-available" is gone from the documents.

## Consequences

- Anyone may use, change, distribute and sell SkillCDN, inside a product or as a service, a competing one included, under the conditions of Apache 2.0: the license and the notice go with a copy, and a changed file says that it was changed. What stays ours is the name.
- An adopter writes `Apache-2.0` into its list, and the console and anything else built on the packages inherits no restriction from them.
- The license no longer reserves offering SkillCDN as a competing service, which is what ADR-0001 chose it for. This cannot be undone for what is released under it: a later decision could change the license of later versions only.
- The specifications in `docs/specs` were under Apache 2.0 already ([ADR-0025](0025-a-skill-on-the-wire-is-assembled-from-its-sources.md)) and keep the license file of their directory. The rule for dependencies does not change: permissive licenses only.
- How the license of a pack is read does not change: a repository under the Functional Source License is still read as restrictive ([the format](../specs/skill-repo.md#licenses)). This repository, which is a pack itself, is now read as permissive.
- **Rejected:**
  - keeping the license and granting exceptions on request: every adopter would have to ask, and what is asked for one company at a time is no standard;
  - MIT: it says nothing of patents, and it is not what the earlier versions become, so old and new versions would have stood under different terms;
  - a copyleft license: it binds what is built on the packages, which is what this change frees;
  - the new license for new versions alone: an installation would have to upgrade to get the terms, and each old version would stay restricted until its date.
