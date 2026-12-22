---
"@skillcdn/web": patch
---

The documentation the package carries, and the pages `skillcdn-web build` makes from it, lead to the files of the package's own version: a link into the repository names the tag of the release, `@skillcdn/web@<version>`, and no longer the main branch. A page of an installation that links to a decision or to a source file shows what held when its version was made, and the link still leads somewhere after the file moves. The other packages have done so since 0.8.0; this one carried the documentation as its sources, whose links the build makes, and was left out.

The pages built in a checkout of the repository, and those of the image, lead to the main branch as before.
