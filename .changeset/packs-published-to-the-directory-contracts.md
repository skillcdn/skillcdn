---
"@skillcdn/core": patch
---

The contracts of publishing a pack to a deployment's own directory. `REST_ROUTES.packs`, `packPath` and `packArchivePath` name the routes under `/api/v1/packs/local/<owner>/<name>`; `restPublishedSchema`, `restPackSchema` and `restPublishRefusedSchema` are what they answer, and with `restWithdrawnSchema` what the operator's operations on a pack answer at the admin API; `restPackTokenSchema`, `restPublicationsSchema` and `restDirectoryPacksSchema` are the operator's lists of tokens, of what was published and of the packs of the directory. `packChanges` compares two trees by path and digest and says what changes for the agents that read the pack: the rule files, the skills by their folders, the script files under a skill's folder, and the other files, of which `PUBLISH_OTHERS_NAMED` are named in all; `first` says that no tree was in place before.
