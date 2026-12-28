---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/cli": patch
---

Every license of the SPDX License List that the Open Source Initiative approved or the Free Software Foundation calls free is recognized in a `license` field. `Unlicense`, `EUPL-1.2`, `NCSA`, `MPL-1.1` and `Python-2.0` were texts the reader did not know, so a skill under one was described only in an unverified public repository; so were `(MIT OR Apache-2.0)`, `GPL-3.0+` and `Apache-2.0 WITH LLVM-exception`, for the way they are written.

A `license` field is read for more ways of naming one: the names of licenses in words (`Apache License, Version 2.0`, `GNU General Public License v3.0`, `The MIT License (MIT)`), the addresses of their pages (`https://opensource.org/licenses/MIT`), a name beside the license file that holds its text (`MIT, see LICENSE`, `[MIT](LICENSE)`), and plain words around names (`Dual MIT/Apache-2.0`, `Licensed under the MIT License`). All of them were texts the reader did not know. A name beside anything else (`MIT, see EULA`, `MIT (code only)`) still is. A field that only says which license file holds the terms (`Complete terms in LICENSE.txt`) is skipped as `See LICENSE` is, and a license named twice in a field is named once.

More license texts are recognized: those of PostgreSQL and curl, the ISC license in its older words, the Historical Permission Notice, MPL 1.x, CDDL, CPL, EUPL, GFDL, LPPL, NCSA, UPL, Mulan PSL, the Microsoft public licenses, the PHP license, W3C, AFL, OSL, ECL, the first Artistic License, and the Open Data Commons licenses. A text goes by its own name where it was called by that of a license it mentions, as the EUPL was called GPL.
