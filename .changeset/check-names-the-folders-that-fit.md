---
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

`skillcdn check` names the folders to connect when a pack has more skills than `skills/list` names at its root. Under the line that says so, it lists the highest folders whose skills fit when the folder is connected by its own address, each with how many skills it holds and what their names and descriptions come to: `Folders whose skills fit: marketing (3 skills, 1203 characters), data/reports (2 skills, 800 characters).` A pack whose skills stand beside one another in one folder is told that no folder of it fits. Until now the report said only that a folder is named when its skills fit, and the commands serve a directory at its root alone, so an author had to connect each folder to a deployment to find out.
