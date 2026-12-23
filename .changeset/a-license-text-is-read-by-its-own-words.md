---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

A license text that reserves its content is read as restrictive, whatever license it names for a part. `Proprietary. All rights reserved. Third-party parts are under the Apache License, Version 2.0.` was read as Apache-2.0, and an unverified public repository under it was served in full; it is now described only. The same holds for a text that forbids passing its content on or allows personal, internal, evaluation or non-commercial use only, for one that turns into an open license later, and for the older Creative Commons deeds that say `NoDerivs`. A `license` field that says `constructor` is a text the reader does not know.

A permissive text goes by the license it names first: the text of the GPL was called AGPL or LGPL, which it mentions further on, and that of the SIL Open Font License was called MIT. The license of the Python Software Foundation is recognized.

An index is read again under these rules (`INDEX_VERSION` 25) when its commit is next asked for; until then the one that is kept is served.
