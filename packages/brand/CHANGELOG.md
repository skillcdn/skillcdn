# @skillcdn/brand

## 0.9.1

No changes in this release.

## 0.9.0

### Minor Changes

- [`dd94bc8`](https://github.com/skillcdn/skillcdn/commit/dd94bc8b3cdf31befe2591edb950583a0aa462c8) Thanks [@samo-lucid](https://github.com/samo-lucid)! - SkillCDN is in beta. From this release on, moving to a newer release breaks nothing that is covered: the addresses, the names and inputs of the tools, the REST API, the SkillCDN Format, the options and exit codes of `skillcdn`, and the variables, the roles and the way up and back of an installation. What is going to change is announced a release ahead, in an entry that begins with `Deprecated:`, and both ways work until a minor takes the old one away: [what a release keeps](https://skillcdn.ai/docs/stability). What a package exports to a program that imports it may still change in a minor.
  
  **To move an installation:** take a backup, get the files of this release and run `./install.sh` again, as [upgrading](https://skillcdn.ai/docs/upgrading) says. This release reads repositories by newer rules (`INDEX_VERSION` 26): an index is made again when its commit is next asked for, and the one from before answers until then. How much index an installation holds is bounded now, 4 GiB unless `INDEX_CAPACITY_BYTES` says otherwise: ask the database what yours holds before you update, and set the bound first where that is more. One that searches by meaning also bounds how much it embeds of repositories its operator does not list. The entries about both, under Breaking, say how.
  
  **What changed for whom** is below, once for all the packages and the image: `image` marks what an installation runs.

## 0.8.0

### Patch Changes

- [`04d46c5`](https://github.com/skillcdn/skillcdn/commit/04d46c5e61be40eae44690c02bec5d9a6dbe4573) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The links of the README, the changelog and the pages a package carries into the repository lead to the files of the package's own version, at the tag of its release, and no longer to the main branch. A specification or a decision that moves or changes later does so under no version that is out, and what a link shows is what held when the version was made.
  
  The links of 0.7.1 and earlier lead to the main branch, where the pages they name have moved since; they are left as they are.

- [`654a593`](https://github.com/skillcdn/skillcdn/commit/654a59315532d32def8dc57bc1d65d0ceb64d714) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The license is the Apache License 2.0 from this version on, in place of FSL-1.1-ALv2: no use is reserved any more, a competing product or service included. The package says `Apache-2.0` in its `license` field and carries the text of the license as `LICENSE`, with a `NOTICE`, where it carried `LICENSE.md`.
  
  Versions 0.7.1 and earlier may be used under the Apache License 2.0 as well, so nothing has to be upgraded to have these terms. The [README of the repository](https://github.com/skillcdn/skillcdn#license) says so.
  
  `@skillcdn/brand` is the exception, as before: the pictures of the brand stay under the SkillCDN Trademark Policy, and the name and the logos are not licensed with the code. Its `LICENSE.md`, its README and the policy it ships name the Apache License 2.0 where they named the license of the code.

## 0.7.1

### Patch Changes

- [`fa6886a`](https://github.com/skillcdn/skillcdn/commit/fa6886a6c7143eae990729415c549a78e77fcffa) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The package's README says, near its top, where the documentation of its own version is: the documentation pack pinned to the tag of the release, `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/<name>@<version>:`, which an MCP client connects and `skillcdn find` searches, so that an agent that meets the package on the registry or in `node_modules` reads what describes the version in front of it and not what is next. `CHANGELOG.md` is now among the files the package publishes, and its `homepage` is its page of the documentation.

## 0.7.0

No changes in this release.

## 0.6.6

No changes in this release.

## 0.6.5

No changes in this release.

## 0.6.4

No changes in this release.

## 0.6.3

No changes in this release.

## 0.6.2

No changes in this release.

## 0.6.1

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.3

No changes in this release.

## 0.5.2

No changes in this release.

## 0.5.1

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.1

No changes in this release.

## 0.3.0

No changes in this release.

## 0.1.1

### Patch Changes

- [`e80a1e0`](https://github.com/skillcdn/skillcdn/commit/e80a1e04b8a434da1c9a087741c5abec1a9786cc) Thanks [@samo-lucid](https://github.com/samo-lucid)! - The README says how a repository shows that it is served by SkillCDN: with the badge a deployment serves for its address, which the trademark policy allows, and not with the files of this package. The files are unchanged; this is the first version published by the release workflow, with provenance.
