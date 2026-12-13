---
"@skillcdn/core": patch
---

The contracts of publishing a pack to a deployment's own directory. `REST_ROUTES.packs` and `packPath`, `packArchivePath` and `packRestorePath` name the routes under `/api/v1/packs/local/<owner>/<name>`; `restPublishedSchema`, `restPackSchema`, `restWithdrawnSchema` and `restPublishRefusedSchema` are what they answer; `restPackTokenSchema`, `restPublicationsSchema` and `restDirectoryPacksSchema` are the operator's lists of tokens, of what was published and of the packs of the directory. `packChanges` compares two trees by path and digest and says what changes for the agents that read the pack: the rule files, the skills by their folders, the script files under a skill's folder, and how many other files.
