---
"@skillcdn/client": patch
---

`setPackVisibility({ owner, name? }, visibility)` makes the packs of an owner, or one pack, of a deployment's own directory public or private, or with `null` leaves them to the level above (ADR-0180). It is among the operator's operations (`client.admin`) and an administrator's (`client.manage`) alike, and answers with what was set and what holds now.
