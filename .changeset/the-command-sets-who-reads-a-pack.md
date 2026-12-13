---
"@skillcdn/cli": patch
---

`skillcdn admin visibility <address> public|private|inherit` makes the packs of an owner (`local/<owner>`) or one pack (`local/<owner>/<name>`) of the deployment's directory public or private; `inherit` takes the setting away, so that the owner's or the deployment's decides (ADR-0180). `skillcdn admin packs` says of every pack who reads it, and whether that is the pack's own setting, its owner's or the default. `skillcdn help admin` names the verb, in fewer words for the tokens, the record and a withdrawal.
