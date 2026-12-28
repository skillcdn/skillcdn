import { describe, expect, it } from "vitest";
import {
  classifyLicenseField,
  classifyLicenseFile,
  classifyLicenseText,
  describeLicense,
  isLicenseFileName,
  type LicensedEntry,
  type LicenseFact,
  licenseOfPath,
  localFileUrl,
  MAX_LICENSE_TEXT_LENGTH,
  NO_LICENSE,
  preferredLicenseFile,
  resolveLicense,
  servesInFull,
  skillLicenseOfPath,
  sourceFileUrl,
} from "./license.js";
import { path } from "./testing/parsed.js";

const MIT =
  'MIT License\n\nCopyright (c) 2026 Acme\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction...';
const BSD3 =
  "Copyright (c) 2026, Acme\nAll rights reserved.\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n3. Neither the name of the copyright holder nor the names of its contributors may be used...";
// The license of this repository: it names the license it turns into, and quotes its notice.
const FSL =
  '# Functional Source License, Version 1.1, ALv2 Future License\n\n## Abbreviation\n\nFSL-1.1-ALv2\n\n## Notice\n\nCopyright 2026 Acme\n\n## Grant of Future License\n\nWe hereby irrevocably grant you an additional license to use the Software under the Apache License, Version 2.0 that is effective on the second anniversary of the date we make the Software available. On or after that date, you may use the Software under the Apache License, Version 2.0, in which case the following will apply:\n\nLicensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License.';

const COPYRIGHT = String.fromCodePoint(0xa9);

describe("license files", () => {
  it("are recognized by name, whatever the spelling", () => {
    for (const name of [
      "LICENSE",
      "license",
      "LICENSE.md",
      "LICENSE.txt",
      "LICENSE-MIT",
      "LICENSE-2.0.txt",
      "LICENCE",
      "COPYING",
      "COPYING.LESSER",
      "UNLICENSE",
    ]) {
      expect(isLicenseFileName(name), name).toBe(true);
    }
    for (const name of ["LICENSES", "licenses.md", "README.md", "LICENSE_PLATE.jpg", "SKILL.md"]) {
      expect(isLicenseFileName(name), name).toBe(false);
    }
  });

  it("prefer the plainest name when a directory has several", () => {
    expect(
      preferredLicenseFile([
        path("COPYING"),
        path("LICENSE.md"),
        path("LICENSE"),
        path("LICENSE-APACHE"),
      ]),
    ).toBe("LICENSE");
    expect(preferredLicenseFile([path("skills/x/COPYING"), path("skills/x/LICENCE")])).toBe(
      "skills/x/LICENCE",
    );
    expect(preferredLicenseFile([path("README.md")])).toBeUndefined();
  });
});

describe("classifyLicenseText", () => {
  it.each([
    ["Apache-2.0", "Apache License\nVersion 2.0, January 2004\nhttp://www.apache.org/licenses/"],
    ["MIT", MIT],
    [
      "ISC",
      "ISC License\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.",
    ],
    [
      "0BSD",
      "Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted.",
    ],
    // Its copyright line says "All rights reserved", which is no reservation there.
    ["BSD-3-Clause", BSD3],
    [
      "BSD-2-Clause",
      "Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: 1. ... 2. ...",
    ],
    ["Unlicense", "This is free and unencumbered software released into the public domain."],
    ["CC0-1.0", "CC0 1.0 Universal\n\nStatement of Purpose"],
    ["MPL-2.0", "Mozilla Public License Version 2.0\n\n1. Definitions"],
    // Each names its relatives further on: the text of a license is the one it names first.
    [
      "GPL-3.0",
      "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\nSublicensing is not allowed; section 10 makes it unnecessary.\n\n13. Use with the GNU Affero General Public License.\n\nuse the GNU Lesser General Public License instead of this License.",
    ],
    [
      "GPL-2.0",
      "GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n\nYou may not copy, modify, sublicense, or distribute the Program except as expressly provided under this License.\n\nIf you cannot distribute so as to satisfy simultaneously your obligations under this License and any other pertinent obligations, then as a consequence you may not distribute the Program at all.\n\nuse the GNU Lesser General Public License instead of this License.",
    ],
    [
      "LGPL-3.0",
      "GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\nThis version incorporates the terms and conditions of version 3 of the GNU General Public License.",
    ],
    ["PSF-2.0", "PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2\n\n1. This LICENSE AGREEMENT is"],
    ["AGPL-3.0", "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007"],
    [
      "CC-BY-4.0",
      "Attribution 4.0 International\n\nCreative Commons Corporation is not a law firm",
    ],
    ["CC-BY-SA-4.0", "Attribution-ShareAlike 4.0 International"],
    [
      "Zlib",
      "This software is provided 'as-is'... Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.",
    ],
    ["BSL-1.0", "Boost Software License - Version 1.0 - August 17th, 2003"],
    ["OFL-1.1", "This Font Software is licensed under the SIL Open Font License, Version 1.1."],
    [
      "PostgreSQL",
      "PostgreSQL Database Management System\n\nPortions Copyright (c) 1996-2026, PostgreSQL Global Development Group\n\nPermission to use, copy, modify, and distribute this software and its documentation for any purpose, without fee, and without a written agreement is hereby granted, provided that the above copyright notice and this paragraph and the following two paragraphs appear in all copies.",
    ],
    [
      "curl",
      "COPYRIGHT AND PERMISSION NOTICE\n\nCopyright (c) 1996 - 2026, Daniel Stenberg, and many contributors. All rights reserved.\n\nPermission to use, copy, modify, and distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nExcept as contained in this notice, the name of a copyright holder shall not be used in advertising or otherwise to promote the sale of this Software.",
    ],
    [
      "ISC",
      "Permission to use, copy, modify, and distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.",
    ],
    [
      "HPND",
      "Permission to use, copy, modify, and distribute this software and its documentation for any purpose and without fee is hereby granted, provided that the above copyright notice appear in all copies and that both that copyright notice and this permission notice appear in supporting documentation.",
    ],
    ["MPL-1.1", "MOZILLA PUBLIC LICENSE\nVersion 1.1\n\n1. Definitions."],
    [
      "LGPL-2.0",
      "GNU LIBRARY GENERAL PUBLIC LICENSE\nVersion 2, June 1991\n\nThe ordinary GNU General Public License covers the rest.",
    ],
    ["Artistic-2.0", "The Artistic License 2.0\n\nCopyright (c) 2000-2006, The Perl Foundation."],
    [
      "Artistic-1.0",
      'The "Artistic License"\n\nPreamble\n\nThe intent of this document is to state the conditions under which a Package may be copied.',
    ],
    // Each names the licenses it goes together with, or parts of itself, further on.
    [
      "EUPL-1.2",
      "EUROPEAN UNION PUBLIC LICENCE v. 1.2\n\nCompatible Licences: GNU General Public License (GPL) v. 2, v. 3, Mozilla Public Licence (MPL) v. 2.",
    ],
    ["NCSA", `University of Illinois/NCSA Open Source License\n\n${MIT}`],
    [
      "GFDL-1.3",
      "GNU Free Documentation License\nVersion 1.3, 3 November 2008\n\nrelease under the GNU General Public License.",
    ],
    [
      "CDDL-1.0",
      "COMMON DEVELOPMENT AND DISTRIBUTION LICENSE (CDDL) Version 1.0\n\n1. Definitions.",
    ],
    ["MulanPSL-2.0", "Mulan Permissive Software License\uff0cVersion 2 (Mulan PSL v2)"],
    ["UPL-1.0", "The Universal Permissive License (UPL), Version 1.0"],
    ["PHP-3.01", "The PHP License, version 3.01\nCopyright (c) The PHP Group."],
    ["LPPL-1.3c", "The LaTeX Project Public License\n\nLPPL Version 1.3c 2008-05-04"],
    [
      "OSL-3.0",
      "This Open Software License applies to any work with this notice: Licensed under the Open Software License version 3.0",
    ],
    ["ODbL-1.0", "ODC Open Database License (ODbL)\n\nPreamble"],
    ["ODC-By-1.0", "ODC Attribution License (ODC-By)\n\nPreamble"],
    ["PDDL-1.0", "ODC Public Domain Dedication and Licence (PDDL)\n\nPreamble"],
  ])("recognizes %s as one that allows copies to be passed on", (name, text) => {
    expect(classifyLicenseText(text)).toEqual({ kind: "permissive", name });
  });

  it.each([
    ["CC-BY-NC-4.0", "Attribution-NonCommercial 4.0 International"],
    ["CC-BY-ND-4.0", "Attribution-NoDerivatives 4.0 International"],
    ["CC-BY-ND-3.0", "Creative Commons Attribution-NoDerivs 3.0 Unported"],
    ["PolyForm-Noncommercial-1.0.0", "PolyForm Noncommercial License 1.0.0"],
    ["BUSL-1.1", "Business Source License 1.1"],
    ["SSPL-1.0", "Server Side Public License (SSPL) VERSION 1, OCTOBER 16, 2018"],
    ["Elastic-2.0", "Elastic License 2.0 (ELv2)"],
    ["Commons-Clause", '"Commons Clause" License Condition v1.0'],
    ["FSL-1.1-MIT", "Functional Source License, Version 1.1, MIT Future License"],
    ["FSL-1.1", "Functional Source License, Version 1.1"],
    ["All rights reserved", "Copyright (c) 2026 Acme. All rights reserved."],
    ["CC-BY-NC-4.0", "This work is licensed under CC BY-NC 4.0."],
    ["CC-BY-NC-ND-4.0", "Shared under CC BY-NC-ND 4.0, with attribution."],
    ["CC-BY-NC-SA-4.0", "Terms: https://creativecommons.org/licenses/by-nc-sa/4.0/"],
  ])("recognizes %s as one that keeps copies at the source", (name, text) => {
    expect(classifyLicenseText(text)).toEqual({ kind: "restrictive", name });
  });

  it("reads a text as the license it names itself, not as one it quotes", () => {
    // The license a source-available text turns into later, the change license of another, and
    // the license a condition is added to are all quoted by texts that keep copies at the source.
    expect(classifyLicenseText(FSL)).toEqual({ kind: "restrictive", name: "FSL-1.1-ALv2" });
    expect(
      classifyLicenseText(
        "Business Source License 1.1\n\nChange License: Apache License, Version 2.0",
      ),
    ).toEqual({ kind: "restrictive", name: "BUSL-1.1" });
    expect(
      classifyLicenseText(
        `${MIT}\n\n"Commons Clause" License Condition v1.0\n\nThe Software is provided to you by the Licensor under the License, as defined below, subject to the following condition.`,
      ),
    ).toEqual({ kind: "restrictive", name: "Commons-Clause" });
  });

  it.each([
    [
      "Proprietary",
      "Proprietary. All rights reserved. Third-party parts are under the Apache License, Version 2.0.",
    ],
    [
      "Proprietary",
      "This software and its documentation are confidential and proprietary to Acme. Some parts are under the GNU General Public License, version 3.",
    ],
    ["Proprietary", `Acme Proprietary License\n\nThird-party notices\n\n${MIT}`],
    [
      "All rights reserved",
      "Copyright 2026 Acme. All rights reserved. This package has third-party components under the Mozilla Public License, Version 2.0.",
    ],
    [
      "All rights reserved",
      `Copyright (c) 2026 Acme, Inc. All rights reserved.\n\nThird-party software\n\n${MIT}`,
    ],
    [
      undefined,
      "You may not redistribute this software. The icons are under the MIT license: Permission is hereby granted, free of charge, to any person obtaining a copy of the icons.",
    ],
    [
      undefined,
      "The bundled fonts are licensed under the SIL Open Font License 1.1; ask Acme about the rest.",
    ],
    [
      undefined,
      "Use of these materials is governed by your agreement with Acme. You may not extract, reproduce, or distribute them. Parts of them are under the Apache License, Version 2.0.",
    ],
    [undefined, "Internal use only. Built on code under the Apache License, Version 2.0."],
    [
      undefined,
      "Unauthorized copying of these files, via any medium, is strictly prohibited. zlib: Altered source versions must be plainly marked as such.",
    ],
    [
      undefined,
      "No part of this book may be reproduced in any form. Its code is under the Apache License, Version 2.0.",
    ],
    [undefined, `${MIT}\n\nThe software may be used for non-commercial purposes only.`],
    [undefined, `${MIT}\n\nYou may not use the software for commercial purposes.`],
    // A sentence behind an open text that takes back what the text allows.
    [undefined, `${MIT}\n\nYou are not permitted to redistribute the instructions of this skill.`],
    [undefined, `${MIT}\n\nDo not redistribute the instructions of this skill.`],
    [undefined, `${MIT}\n\nLicensees are not allowed to copy, share or publish the references.`],
    [
      undefined,
      `${MIT}\n\nPlease don${String.fromCodePoint(0x2019)}t share or resell these files.`,
    ],
    [undefined, `${MIT}\n\nIf you had this skill from Acme, do not redistribute it.`],
    // An open license for a part, and all rights kept in the content.
    [
      "All rights reserved",
      "The code is under the Apache License, Version 2.0. The skill content is all rights reserved.",
    ],
    [
      "All rights reserved",
      "The instructions and the references are all rights reserved. The scripts are under the Apache License, Version 2.0.",
    ],
    [
      "All rights reserved",
      "Code: Apache License, Version 2.0\nSkill content: All rights reserved",
    ],
    [
      undefined,
      "## Grant of Future License\n\nWe grant you an additional license under the GNU General Public License version 3 on the fourth anniversary.",
    ],
  ])(
    "reads a text that keeps what it covers as closed (%s), whatever it names for parts: %s",
    (name, text) => {
      expect(classifyLicenseText(text)).toEqual({ kind: "restrictive", name });
    },
  );

  it.each([
    [
      "Apache-2.0",
      'Copyright 2026 Acme. All rights reserved.\n\nLicensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the License.',
    ],
    ["MIT", `Copyright (c) 2026 Acme. All rights reserved.\n\n${MIT}`],
    ["MIT", `${MIT}\n\n## Third-party notices\n\n${BSD3}\n\nApache License, Version 2.0`],
    [
      "Apache-2.0",
      "This is under the Apache License, Version 2.0. The name and the logo of Acme may not be used to endorse products made from it.",
    ],
    [
      "Apache-2.0",
      "The bundled fonts are under the SIL Open Font License. Everything else is under the Apache License, Version 2.0.",
    ],
    // What a copyright line says of rights is no word on the content, however it is written.
    ["MIT", `Copyright (c) 2026 Acme: All rights reserved.\n\n${MIT}`],
    ["MIT", `Copyright: 2026 Acme\nAll rights reserved\n\n${MIT}`],
    // Nor is a sentence that forbids nothing of passing the content on,
    [
      "MIT",
      `${MIT}\n\nThe notices do not modify the license. You are not required to accept it, and you are not permitted to use the name of Acme. We do not sell or share what you send us.`,
    ],
    // or one of an open license, for whoever does not accept it, or as a condition of a grant.
    [
      "MIT",
      `If you do not agree, do not download, install, copy, distribute or use the software.\n\n${MIT}`,
    ],
    [
      "MIT",
      `${MIT}\n\nDo not use, modify, or distribute the package, if you do not accept this license. You may change it for yourself, provided that you do not distribute the modified version.`,
    ],
  ])("reads the license of the text itself, %s, beside what else it says: %s", (name, text) => {
    expect(classifyLicenseText(text)).toEqual({ kind: "permissive", name });
  });

  /** An open license for the code, beside which the words of a text are read. */
  const CODE = "The code is under the Apache License, Version 2.0.";

  it.each([
    // A notice that says what it is of,
    "The skill content is (c) 2026 Acme, all rights reserved.",
    `The skill content is ${COPYRIGHT} 2026 Acme Inc. All rights reserved.`,
    "The instructions and references are copyright 2026 Acme, Inc. All rights reserved.",
    `Skill content ${COPYRIGHT} 2026 Acme. All rights reserved.`,
    "Copyright (c) 2026 Acme (skill content). All rights reserved.",
    "Copyright (c) 2026 Acme Inc. The skill content is all rights reserved.",
    "Copyright in the skill content is held by Acme, all rights reserved.",
    "The skill content belongs to Acme. All rights reserved.",
    "The code is MIT and the skill content is (c) 2026 Acme, all rights reserved.",
    // rights that are named with what they are in,
    "All rights to the skill content are reserved.",
    "All rights, title and interest in the documentation are reserved by Acme.",
    "The prompts are Acme's; all rights to them are reserved.",
    "All rights reserved for the skill content.",
    "Acme reserves all rights in the skills and their references.",
    "We reserve all rights to everything else.",
    // a label, whatever it is written in,
    "**Skill content**: All rights reserved",
    "_Skill content_ - All rights reserved",
    "Skill content (skills/): All rights reserved.",
    "Skill content (all rights reserved).",
    "[Skill content](skills/): All rights reserved.",
    "- `skills/`: (c) 2026 Acme Inc. All rights reserved.",
    "Skill content:\n\nCopyright (c) 2026 Acme. All rights reserved.",
    "Skill content:\n- All rights reserved",
    // a row of a table,
    "| Path | License |\n|---|---|\n| src/ | Apache-2.0 |\n| skills/ | All rights reserved |",
    "|`skills/**`|**All rights reserved**|",
    "| Skill content | (c) 2026 Acme | All rights reserved |",
    "| All rights reserved | skills/, docs/ |",
    "skills/ | All rights reserved",
    // or a heading over it.
    "## Skill content\n\nCopyright (c) 2026 Acme. All rights reserved.",
    "SKILL CONTENT\n-------------\nCopyright (c) 2026 Acme\nAll rights reserved.",
    // Something else that is named may be the content.
    "Data files: All rights reserved",
    "The fonts are all rights reserved.",
    "The logo and the skill content are all rights reserved.",
  ])("reads a text that reserves the content beside an open license as closed: %s", (words) => {
    for (const text of [`${CODE}\n\n${words}`, `${words}\n\n${CODE}`, `${MIT}\n\n${words}`]) {
      expect(classifyLicenseText(text), text).toEqual({
        kind: "restrictive",
        name: "All rights reserved",
      });
    }
  });

  it.each([
    "The skill content is not covered by this license.",
    "The skills under skills/ do not share this license.",
    "The contents of the skills folder are not licensed under the MIT License.",
    "This license does not cover the skill content.",
    "This license applies to everything except the skills.",
    "Not for redistribution.",
    "Skill content: not for redistribution.",
    "| skills/ | Not for redistribution |",
    "You may **not** redistribute the instructions.",
    "The instructions must not be copied outside Acme.",
    "Do not redistribute the logo or this skill.",
    "Do not redistribute to third parties.",
    "Distribution to third parties is prohibited.",
    "You may not redistribute, and may not use our logo.",
    "The logo is ours and the skills may not be copied.",
    "Users must ensure that others do not redistribute the skill.",
    "Please do not redistribute this package without our written permission.",
    "Please do not redistribute this package without a license from Acme.",
    "Do not redistribute this package, with or without this license file.",
    // A permission that nobody has,
    "You do not have permission to redistribute the skills.",
    "You don't have the right to copy or share the skill content.",
    "The code is MIT, but you have no right to redistribute the instructions.",
    "You do not have permission to use the skills commercially.",
    "You are not granted permission to redistribute the skills.",
    "Users do not have permission to copy these files.",
    "Nobody has permission to sell the skills.",
    "The authors do not grant you the right to redistribute the skills.",
    "These terms do not allow you to redistribute the skills.",
    "We do not permit redistribution of the skills.",
    // or that is not given,
    "No permission is granted to copy the skills.",
    "No permission is given to you to copy, modify or distribute the skills.",
    "No permission is granted to use the skills.",
    "No right to redistribute the instructions is granted.",
    "No license is granted for the prompts.",
    "No rights to the skill content are given.",
    "No permission to copy the skills.",
    "Permission is not granted to copy the skills.",
    "Permission to copy the prompts is denied.",
    // a sentence without its verb,
    "Redistribution of the skills prohibited.",
    "Copying or redistribution of the skills not permitted.",
    "Reproduction of the documentation, in whole or in part, strictly forbidden.",
    "Redistribution of the skills: not allowed.",
    "- Redistribution of the skills prohibited\n- Ask us first",
    "| Redistribution of the skills | prohibited |",
    // content that is said not to be open source,
    "The prompts are not open source.",
    "The skills and the prompts aren't open-source software.",
    "The code is open source but the prompts are not open-sourced.",
    "The skills are Acme's. They are not open source.",
    "This repository includes prompts that are not open source.",
    "The skills are free to read, but not open source.",
    "The prompts (not open source) are Acme's.",
    "Skill content: not open source.",
    "| skills/ | not open source |",
    "The prompts are not free software.",
    "The skills are closed source.",
    "This repository is not open source.",
    // and a license, or a word of the owner's, to be had first.
    "Commercial use of the skills requires a paid license.",
    "Commercial use requires a separate license.",
    "Redistribution of the skills requires our prior written permission.",
    "Redistribution outside Acme needs Acme's consent.",
    "Use of the skills requires a commercial license.",
    "For commercial use of the skills, a paid license is required.",
    "For commercial use you must purchase a commercial license.",
    "You need a paid license to redistribute the skills.",
    "You must obtain a separate license for commercial use of the skills.",
    "A separate license from Acme is required to use the skills.",
  ])(
    "reads a text that leaves the content out, or forbids passing it on, as closed: %s",
    (words) => {
      for (const text of [`${MIT}\n\n${words}`, `${words}\n\n${MIT}`]) {
        expect(classifyLicenseText(text), text).toEqual({ kind: "restrictive", name: undefined });
      }
    },
  );

  it.each([
    // The notice of a holder, however its name is written, and of a project by its name.
    "Copyright (c) 2026 Acme Inc. and contributors: All rights reserved.",
    "Copyright (c) 2026 J. R. Smith and others: All rights reserved.",
    "Copyright (c) 2026 Acme Co., Ltd. All rights reserved.",
    "Copyright (c) 2026, Acme Skills Team. All rights reserved.",
    "Acme Inc.: All rights reserved.",
    `Acme Skills ${COPYRIGHT} 2026 Acme. All rights reserved.`,
    // The notice of the whole, which the license opens.
    "This software is owned by Acme. All rights reserved.",
    "This program and all its documentation are copyright (c) 2026 Acme. All rights reserved.",
    // Rights in what is not the content: a mark,
    "Logos: All rights reserved.",
    "**Logos and trademarks** (c) 2026 Acme, all rights reserved.",
    "| Logos | All rights reserved |",
    "| logo.svg, the Acme name | Proprietary |",
    "The logos in the documentation are all rights reserved.",
    "All rights to the Acme logo are reserved.",
    "Acme reserves all rights in its trademarks.",
    "This license does not cover the Acme logo.",
    "You may not redistribute the Acme logo.",
    "The Acme logo may not be redistributed.",
    "Logos: not for redistribution.",
    "Unauthorized use of the Acme trademarks is prohibited.",
    "You do not have permission to redistribute the Acme logo.",
    "No permission is granted to use the Acme name or logo.",
    "No right is granted to the trademarks of Licensor even if such marks are included in the Original Work.",
    "This license does not grant you rights to use any contributors' name, logo, or trademarks.",
    "Redistribution of the logo prohibited.",
    "The logo is not open source.",
    "Commercial use of the Acme logo requires a separate license.",
    // or what was taken in from others.
    "The packages under vendor/ are not open source.",
    "Redistribution of the packages under vendor/ requires a separate license.",
    "No license is granted for third-party content.",
    "We do not have permission to redistribute the Foo engine.",
    "The packages under vendor/ do not share this license.",
    "Bundled packages are not covered by this license.",
    "Everything under third_party/: all rights reserved.",
    "Do not redistribute the packages under vendor/.",
    // Words that take back nothing the license gives,
    "All rights not expressly granted are reserved.",
    "All rights in the software that are not granted here are reserved.",
    "The scripts do not share what you send.",
    "You have permission to copy the skills.",
    "No permission is needed to copy the skills.",
    "You do not need a license to redistribute the skills.",
    "Commercial use of the skills does not require a separate license.",
    "For commercial use, no license is required.",
    "No patent license is granted to make, use, sell or offer to sell embodiments of any patent claims.",
    "Do not add files you do not have the right to share.",
    "The script does not have permission to copy files.",
    // of something beside the pack,
    "The hosted service is not open source.",
    "This pack talks to Acme Cloud, which is not open source.",
    "The editor this pack was made with is not open source.",
    "This repository is not open source software's only home.",
    "Commercial support requires a subscription.",
    "Use of the hosted service requires a paid license.",
    // of other terms than these,
    "A commercial license is available.",
    "Distribution in closed source products requires a commercial license.",
    "For commercial use in closed source products, a commercial license is required.",
    "If you need a commercial license to redistribute the skills, write to us.",
    "Redistribution other than under this license requires our written permission.",
    // a condition the license makes too,
    "Please do not redistribute this package without this license file.",
    "Do not distribute copies without the copyright notice.",
    "If you do not agree to these terms, you have no right to copy the skills.",
    "Redistribution requires a copy of this license.",
    "Commercial use requires attribution.",
    "You may not redistribute the skills without including a copy of this license.",
    // and content under another open license.
    "The documentation is not covered by this license; it is licensed under CC BY 4.0.",
    "The documentation is not open source software; it is licensed under CC BY 4.0.",
  ])("reads an open text as open beside words that keep nothing of the content: %s", (words) => {
    for (const text of [`${MIT}\n\n${words}`, `${words}\n\n${MIT}`]) {
      expect(classifyLicenseText(text), text).toMatchObject({ kind: "permissive" });
    }
  });

  it("takes the title of a text for the name of the project, and a heading in it for a part", () => {
    const notice = "Copyright (c) 2026 Acme. All rights reserved.";
    expect(classifyLicenseText(`# Acme Skills\n\n${notice}\n\n${MIT}`).kind).toBe("permissive");
    expect(classifyLicenseText(`${MIT}\n\n# Acme Skills\n\n${notice}`).kind).toBe("restrictive");
    // A section that grants what its notice is of opens it.
    expect(classifyLicenseText(`# Code\n\n${MIT}\n\n# Skills\n\n${notice}\n\n${BSD3}`).kind).toBe(
      "permissive",
    );
  });

  it("answers for a text made to be slow to read", () => {
    for (const words of [
      "logos: all rights reserved\n",
      "| logos | all rights reserved |\n",
      "| ",
      "- a\n",
      "# skills\n(c) a. all rights reserved.\nthe code is under the apache license\n",
      "all rights to ",
      "(c) a (b), all rights reserved ",
      "do not copy the logo, ",
      "the packages under ",
      "the program and ",
      "license does not cover any ",
      "do not copy without the ",
      "A. ",
      "*",
      "_",
      "(",
      "\n",
      "third-party gnu general public license ",
      "all rights reserved third-party apache license ",
      "may not copy or ",
      "may not a,",
      "do not a,",
      "not permitted to a, ",
      "copyright a ",
      "content: ",
      "are all rights ",
      "you do not have permission to a, ",
      "you do not have permission to copy the logo, ",
      "no right to ",
      "permission to copy ",
      "commercial use requires a paid, ",
      "you need a paid license from a ",
      "is a, not open source ",
      "no a a a license ",
      "distribution ",
      "only for a ",
      "cc-by ",
      "mozilla public license ",
      "permission to use, copy, modify, ",
      "a",
    ]) {
      const text = words.repeat(Math.ceil(MAX_LICENSE_TEXT_LENGTH / words.length));
      expect(classifyLicenseText(text).kind, words).toBe("restrictive");
    }
  });

  it("treats what it does not recognize as restrictive, and looks at a bounded prefix", () => {
    expect(classifyLicenseText("You may look but not touch.")).toEqual({
      kind: "restrictive",
      name: undefined,
    });
    expect(classifyLicenseText("")).toEqual({ kind: "restrictive", name: undefined });
    // A number some license has is not that license, nor are the plain words of its title, nor
    // a permission that begins as an open one does and is for some purposes alone.
    for (const text of [
      "Acme Source Terms, Version 2.0",
      "Acme Open Software License 1.0",
      "A public license of Acme's own, such as the Mozilla Public License",
      "Permission to use, copy, modify, and distribute this software and its documentation for educational, research, and not-for-profit purposes, without fee and without a signed licensing agreement, is hereby granted.",
    ]) {
      expect(classifyLicenseText(text).kind, text).toBe("restrictive");
    }
    const late = `${"x ".repeat(MAX_LICENSE_TEXT_LENGTH)}${MIT}`;
    expect(classifyLicenseText(late).kind).toBe("restrictive");
    expect(classifyLicenseText(`${MIT}\n${"y".repeat(MAX_LICENSE_TEXT_LENGTH)}`).name).toBe("MIT");
  });

  it("names the file it read, and calls an unreadable file unrecognized", () => {
    expect(classifyLicenseFile(path("LICENSE"), MIT)).toEqual({
      kind: "permissive",
      name: "MIT",
      source: "LICENSE",
    });
    expect(classifyLicenseFile(path("skills/x/LICENSE"), undefined)).toEqual({
      kind: "restrictive",
      name: undefined,
      source: "skills/x/LICENSE",
    });
  });
});

describe("classifyLicenseField", () => {
  const at = path("skills/x/SKILL.md");
  it.each([
    ["MIT", "MIT"],
    ["mit", "MIT"],
    ["MIT License", "MIT"],
    ["The MIT License", "MIT"],
    ["Apache-2.0", "Apache-2.0"],
    ["Apache License 2.0", "Apache-2.0"],
    ["Apache 2.0", "Apache-2.0"],
    ["BSD-3-Clause", "BSD-3-Clause"],
    ["GPL-3.0-or-later", "GPL-3.0"],
    ["GPLv3", "GPL-3.0"],
    ["CC-BY-4.0", "CC-BY-4.0"],
    ["CC BY-SA 4.0", "CC-BY-SA-4.0"],
    ["CC0-1.0", "CC0-1.0"],
    ["Public domain", "CC0-1.0"],
    ["MIT OR Apache-2.0", "MIT / Apache-2.0"],
    ["(MIT OR Apache-2.0)", "MIT / Apache-2.0"],
    ["Apache-2.0 WITH LLVM-exception", "Apache-2.0"],
    ["(GPL-2.0-only WITH Classpath-exception-2.0) OR MIT", "GPL-2.0 / MIT"],
    ["GPL-3.0+", "GPL-3.0"],
    ["Unlicense", "Unlicense"],
    ["The Unlicense", "Unlicense"],
    // The licenses of the SPDX list that are open, in whatever case they are written.
    ["curl", "curl"],
    ["postgresql", "PostgreSQL"],
    ["EUPL-1.2", "EUPL-1.2"],
    ["MPL-1.1", "MPL-1.1"],
    ["Python-2.0", "Python-2.0"],
    ["GFDL-1.3-only", "GFDL-1.3"],
    ["NCSA", "NCSA"],
  ])("reads %s as permissive %s", (value, name) => {
    expect(classifyLicenseField(at, value)).toEqual({ kind: "permissive", name, source: at });
  });

  it.each([
    ["Proprietary", "Proprietary"],
    ["All rights reserved", "All rights reserved"],
    ["UNLICENSED", "All rights reserved"],
    ["CC-BY-NC-4.0", "CC-BY-NC-4.0"],
    ["CC BY-NC-SA 4.0", "CC-BY-NC-SA-4.0"],
    ["BUSL-1.1", "BUSL-1.1"],
    ["FSL-1.1-ALv2", "FSL-1.1-ALv2"],
    ["FSL-1.1-MIT", "FSL-1.1-MIT"],
    ["FSL-1.0-Apache-2.0", "FSL-1.1"],
    ["MIT AND Commons-Clause", "MIT / Commons-Clause"],
    ["MIT WITH Commons-Clause", "MIT / Commons-Clause"],
    ["(MIT AND Proprietary)", "MIT / Proprietary"],
    ["Ask Acme first", "Ask Acme first"],
    ["In-house use only", "In-house use only"],
    ["Per our agreement, no redistribution", "Per our agreement, no redistribution"],
    ["Proprietary - terms in TERMS.md", "Proprietary - terms in TERMS.md"],
    // A field that points elsewhere and keeps the content in the same breath says something.
    ["See EULA - all rights reserved", "See EULA - all rights reserved"],
    ["see proprietary terms; do not redistribute", "see proprietary terms; do not redistribute"],
    ["See LICENSE - do not redistribute", "See LICENSE - do not redistribute"],
    [
      "See LICENSE - the skills are not open source",
      "See LICENSE - the skills are not open source",
    ],
    ["In LICENSE.md: non-commercial use only", "In LICENSE.md: non-commercial use only"],
    ["Per the LICENSE file (CC BY-NC 4.0)", "CC-BY-NC-4.0"],
    // An open license for a part, and all rights kept in the content.
    [
      "Code is Apache-2.0, skill content is all rights reserved",
      "Code is Apache-2.0, skill content is all rights reserved",
    ],
    // The names a plain object answers to are not licenses.
    ["constructor", "constructor"],
    ["MIT / constructor", "MIT / constructor"],
  ])("reads %s as restrictive %s", (value, name) => {
    expect(classifyLicenseField(at, value)).toEqual({ kind: "restrictive", name, source: at });
  });

  it.each([
    ["MIT", ["MIT License.", "The MIT License (MIT)", "MIT licensed", "License: MIT"]],
    [
      "MIT",
      ["Licensed under the MIT license", "Open source (MIT)", "SPDX-License-Identifier: MIT"],
    ],
    // A name beside a word on where its text is,
    ["MIT", ["MIT, see LICENSE", "MIT (see LICENSE)", "MIT (LICENSE)", "MIT; see ../LICENSE.txt"]],
    ["MIT", ["MIT. LICENSE.txt has complete terms", "MIT - see the LICENSE file for details"]],
    ["MIT", ["[MIT](LICENSE)", "MIT, full text in LICENSE", "MIT, see LICENSE in the root"]],
    // or the address of the text, alone or beside it.
    ["MIT", ["https://opensource.org/licenses/MIT", "https://spdx.org/licenses/MIT.html"]],
    [
      "MIT",
      ["https://choosealicense.com/licenses/mit/", "MIT <https://opensource.org/license/mit>"],
    ],
    [
      "MIT",
      ["[MIT](https://opensource.org/licenses/MIT)", "MIT: https://opensource.org/licenses/MIT."],
    ],
    ["Apache-2.0", ["Apache License, Version 2.0", "Apache License Version 2.0", "Apache 2"]],
    [
      "Apache-2.0",
      ["https://www.apache.org/licenses/LICENSE-2.0", "Apache-2.0 (Apache License 2.0)"],
    ],
    [
      "Apache-2.0",
      [
        "http://www.apache.org/licenses/LICENSE-2.0.txt",
        "https://opensource.org/license/apache-2-0",
      ],
    ],
    ["MIT / Apache-2.0", ["Dual MIT/Apache-2.0", "Dual-licensed under MIT or Apache-2.0"]],
    [
      "MIT / Apache-2.0",
      ["MIT, Apache-2.0", "MIT & Apache-2.0", "MIT or Apache-2.0, at your option"],
    ],
    // The names the SPDX License List gives in words.
    [
      "GPL-3.0",
      ["GNU General Public License v3.0 only", "GNU General Public License (GPL), version 3"],
    ],
    [
      "GPL-3.0",
      ["GPL v3", "GNU GPLv3", "GPL-3.0 or later", "https://www.gnu.org/licenses/gpl-3.0.en.html"],
    ],
    [
      "LGPL-2.1",
      ["GNU Lesser General Public License, version 2.1 or (at your option) any later version"],
    ],
    ["AGPL-3.0", ["GNU Affero General Public License v3.0 or later"]],
    ["MPL-2.0", ["Mozilla Public License 2.0", "https://www.mozilla.org/en-US/MPL/2.0/"]],
    ["BSD-3-Clause", ['BSD 3-Clause "New" or "Revised" License', "3-Clause BSD License"]],
    ["CDDL-1.0", ["Common Development and Distribution License 1.0"]],
    [
      "CC0-1.0",
      [
        "Creative Commons Zero v1.0 Universal",
        "https://creativecommons.org/publicdomain/zero/1.0/",
      ],
    ],
    ["CC-BY-4.0", ["Creative Commons Attribution 4.0 International (CC BY 4.0)"]],
    ["CC-BY-SA-4.0", ["Creative Commons Attribution Share Alike 4.0 International"]],
    ["CC-BY-SA-4.0", ["https://creativecommons.org/licenses/by-sa/4.0/deed.en"]],
  ])("reads %s from the ways it is written in: %s", (name, values) => {
    for (const value of values) {
      expect(classifyLicenseField(at, value), value).toEqual({
        kind: "permissive",
        name,
        source: at,
      });
    }
  });

  it.each([
    // A name and something beside it that the reader does not know,
    "MIT, see EULA",
    "MIT, see TERMS.md",
    "MIT, see LICENSE-CONTENT",
    "MIT, see LICENSE; the content is ours",
    "MIT see LICENSE and TERMS",
    "MIT (code only)",
    "MIT for the code",
    "MIT with attribution",
    "MIT-style",
    "Not MIT",
    "MIT, source available",
    // or a part that keeps the content.
    "MIT, all rights reserved",
    "MIT + Commons Clause",
    "MIT, not for redistribution",
    // The page of a license that keeps it, of none the reader knows, and of another site.
    "https://creativecommons.org/licenses/by-nc/4.0/",
    "https://opensource.org/licenses/Acme",
    "https://opensource.org/licenses/LICENSE",
    "https://acme.example/opensource.org/licenses/MIT",
    "https://github.com/acme/handbook/blob/main/LICENSE",
    "MIT, see https://acme.example/LICENSE",
    "Creative Commons Attribution-NonCommercial 4.0 International",
    "Creative Commons Attribution No Derivatives 4.0 International",
    // Words around a name, and no name.
    "Dual license",
    "Version 2.0",
    "()",
  ])("reads a field that names an open license for a part, or none, as closed: %s", (value) => {
    expect(classifyLicenseField(at, value)).toMatchObject({ kind: "restrictive", source: at });
  });

  it("defers to the next source when the field only points at a file", () => {
    for (const value of [
      "",
      "  ",
      "See LICENSE",
      "see the LICENSE file",
      "LICENSE",
      "LICENSE.md",
      "license.txt",
      "In LICENSE.md",
      "per the LICENSE file",
      "docs/terms.md",
      "See LICENSE.txt for the complete terms",
      "See the LICENSE file at the root of the repository",
      "../LICENSE",
      "(see LICENSE)",
      "Complete terms in LICENSE.txt",
      "LICENSE.txt has complete terms",
    ]) {
      expect(classifyLicenseField(at, value), value).toBeUndefined();
    }
  });

  it("bounds what it keeps of an unrecognized text, and reads a pasted license text", () => {
    const long = "z".repeat(100);
    expect(classifyLicenseField(at, long)?.name).toHaveLength(80);
    const emoji = String.fromCodePoint(0x1f600);
    expect(classifyLicenseField(at, `Custom ${"a".repeat(72)}${emoji} terms`)?.name).toBe(
      `Custom ${"a".repeat(72)}`,
    );
    expect(classifyLicenseField(at, `${MIT}${" more".repeat(20)}`)).toMatchObject({
      kind: "permissive",
      name: "MIT",
    });
  });
});

describe("resolveLicense", () => {
  const skillFile = classifyLicenseFile(path("skills/x/LICENSE"), "All rights reserved.");
  const rootFile = classifyLicenseFile(path("LICENSE"), MIT);
  const skillField = { path: path("skills/x/SKILL.md"), value: "CC-BY-4.0" };
  const nested = { path: path("skills/SKILLCDN.md"), value: "Proprietary" };
  const root = { path: path("SKILLCDN.md"), value: "Apache-2.0" };

  it("lets the nearest source speak: file, field, manifests, root file, root manifest", () => {
    expect(
      resolveLicense({ skillFile, skillField, manifestFields: [nested, root], rootFile }),
    ).toBe(skillFile);
    expect(resolveLicense({ skillField, manifestFields: [nested, root], rootFile })).toMatchObject({
      name: "CC-BY-4.0",
      source: "skills/x/SKILL.md",
    });
    expect(resolveLicense({ manifestFields: [nested, root], rootFile })).toMatchObject({
      kind: "restrictive",
      name: "Proprietary",
      source: "skills/SKILLCDN.md",
    });
    expect(resolveLicense({ manifestFields: [root], rootFile })).toBe(rootFile);
    expect(resolveLicense({ manifestFields: [root] })).toMatchObject({
      name: "Apache-2.0",
      source: "SKILLCDN.md",
    });
    expect(resolveLicense({ manifestFields: [] })).toBe(NO_LICENSE);
  });

  it("skips a field that only points at a file", () => {
    expect(
      resolveLicense({
        skillField: { path: path("skills/x/SKILL.md"), value: "See LICENSE" },
        manifestFields: [],
        rootFile,
      }),
    ).toBe(rootFile);
  });
});

describe("licenseOfPath", () => {
  const repository = classifyLicenseFile(path("LICENSE"), MIT);
  const manifest = (at: string, license?: string): LicensedEntry => ({
    path: at,
    kind: "manifest",
    license,
  });
  const closed = { kind: "restrictive", name: "Proprietary", source: "docs/SKILLCDN.md" };

  it("holds a document to the nearest manifest above it that declares a license", () => {
    const entries = [
      manifest("SKILLCDN.md", "MIT"),
      manifest("docs/SKILLCDN.md", "Proprietary"),
      manifest("docs/open/SKILLCDN.md", "CC-BY-4.0"),
      manifest("docs/plain/SKILLCDN.md"),
      manifest("docs/pointing/SKILLCDN.md", "See LICENSE"),
    ];
    for (const list of [entries, [...entries].reverse()]) {
      expect(licenseOfPath(list, path("docs/price.md"), repository)).toEqual(closed);
      expect(licenseOfPath(list, path("docs/open/a/b.md"), repository)).toMatchObject({
        name: "CC-BY-4.0",
      });
      // A manifest that declares none, or points at a file, leaves the word to the one above it.
      expect(licenseOfPath(list, path("docs/plain/a.md"), repository)).toEqual(closed);
      expect(licenseOfPath(list, path("docs/pointing/a.md"), repository)).toEqual(closed);
      // A folder whose name begins the same is another folder.
      expect(licenseOfPath(list, path("docs-public/a.md"), repository)).toBe(repository);
    }
  });

  const skill = (directory: string, licenseFact?: LicenseFact): LicensedEntry => ({
    path: directory.length === 0 ? "SKILL.md" : `${directory}/SKILL.md`,
    kind: "skill",
    skillDir: directory,
    licenseFact,
  });
  const reserved = classifyLicenseFile(path("skills/kept/LICENSE"), "All rights reserved.");
  const open = classifyLicenseFile(path("skills/open/LICENSE"), MIT);
  const everyOrder = (entries: readonly LicensedEntry[]) => [entries, [...entries].reverse()];

  it.each([
    ["a permissive repository", repository],
    ["a restrictive repository", classifyLicenseFile(path("LICENSE"), "All rights reserved.")],
    ["a repository that says nothing", NO_LICENSE],
  ])("holds a file of a skill to the skill's own license, under %s", (_, above) => {
    const entries = [
      skill("skills/kept", reserved),
      skill("skills/open", open),
      manifest("skills/SKILLCDN.md", "Proprietary"),
    ];
    for (const list of everyOrder(entries)) {
      expect(licenseOfPath(list, path("skills/kept/SKILL.md"), above)).toBe(reserved);
      expect(licenseOfPath(list, path("skills/kept/references/deep/notes.md"), above)).toBe(
        reserved,
      );
      expect(licenseOfPath(list, path("skills/open/SKILL.md"), above)).toBe(open);
      expect(licenseOfPath(list, path("skills/open/references/notes.md"), above)).toBe(open);
      // A folder whose name begins as a skill's does is not the skill's: its manifest speaks.
      expect(licenseOfPath(list, path("skills/kept-notes/a.md"), above)).toMatchObject({
        name: "Proprietary",
        source: "skills/SKILLCDN.md",
      });
      // Nor are the documents outside the skills.
      expect(licenseOfPath(list, path("docs/a.md"), above)).toBe(above);
    }
  });

  it("holds a file to the nearest of the skills its folder is nested in", () => {
    const entries = [
      skill("skills/kept", reserved),
      skill("skills/kept/open", open),
      skill("skills/open", open),
      skill("skills/open/kept", reserved),
    ];
    for (const list of everyOrder(entries)) {
      expect(licenseOfPath(list, path("skills/kept/a.md"), repository)).toBe(reserved);
      expect(licenseOfPath(list, path("skills/kept/open/a.md"), repository)).toBe(open);
      expect(licenseOfPath(list, path("skills/open/a.md"), repository)).toBe(open);
      expect(licenseOfPath(list, path("skills/open/kept/deep/a.md"), repository)).toBe(reserved);
      expect(skillLicenseOfPath(list, path("skills/open/kept/deep/a.md"))).toBe(reserved);
      expect(skillLicenseOfPath(list, path("skills/a.md"))).toBeUndefined();
    }
    // A skill at the root of the repository holds every file of it.
    const root = [skill("", reserved), manifest("docs/SKILLCDN.md", "MIT")];
    expect(licenseOfPath(root, path("docs/a.md"), repository)).toBe(reserved);
    expect(licenseOfPath(root, path("README.md"), repository)).toBe(reserved);
  });

  it("holds a file inside a skill to the skill, whatever a manifest beside or below it declares", () => {
    const entries = [
      skill("group/kept", reserved),
      manifest("group/SKILLCDN.md", "MIT"),
      manifest("group/kept/docs/SKILLCDN.md", "CC-BY-4.0"),
    ];
    for (const list of everyOrder(entries)) {
      expect(licenseOfPath(list, path("group/kept/docs/a.md"), repository)).toBe(reserved);
      expect(licenseOfPath(list, path("group/notes.md"), repository)).toMatchObject({
        kind: "permissive",
        source: "group/SKILLCDN.md",
      });
    }
  });

  it("leaves everything else to the repository's own license", () => {
    // What the root manifest says is already in the repository's, which its license file precedes.
    expect(
      licenseOfPath([manifest("SKILLCDN.md", "Proprietary")], path("docs/a.md"), repository),
    ).toBe(repository);
    // A skill the index resolved no license for says nothing of its files: the manifests above
    // them do, then the repository.
    const unresolved = [skill("docs/unread"), manifest("docs/SKILLCDN.md", "Proprietary")];
    expect(licenseOfPath(unresolved, path("docs/unread/a.md"), repository)).toEqual(closed);
    expect(licenseOfPath([skill("docs/unread")], path("docs/unread/a.md"), repository)).toBe(
      repository,
    );
    // A `license` field is a manifest's to count: the same on another kind of entry is not read.
    expect(
      licenseOfPath(
        [{ path: "docs/SKILL.md", kind: "markdown", skillDir: "docs", license: "Proprietary" }],
        path("docs/a.md"),
        repository,
      ),
    ).toBe(repository);
    expect(licenseOfPath([], path("docs/a.md"), NO_LICENSE)).toBe(NO_LICENSE);
  });
});

describe("what a license means for serving", () => {
  it("describes the fact and where it came from", () => {
    expect(describeLicense(NO_LICENSE)).toBe("none declared");
    expect(describeLicense(classifyLicenseFile(path("LICENSE"), MIT))).toBe("MIT (LICENSE)");
    expect(describeLicense(classifyLicenseFile(path("LICENSE"), "?"))).toBe(
      "unrecognized (LICENSE)",
    );
    expect(describeLicense({ kind: "permissive", name: "MIT", source: undefined })).toBe("MIT");
  });

  it("serves restrictive content only where the repository is verified", () => {
    const reserved = classifyLicenseFile(path("LICENSE"), "All rights reserved.");
    expect(servesInFull(reserved, false)).toBe(false);
    expect(servesInFull(reserved, true)).toBe(true);
    expect(servesInFull(NO_LICENSE, false)).toBe(true);
    expect(servesInFull(classifyLicenseFile(path("LICENSE"), MIT), false)).toBe(true);
  });

  it("points at the file in its commit at the host", () => {
    expect(
      sourceFileUrl(
        { host: "gh", owner: "Acme", name: "skills" },
        "a".repeat(40),
        path("skills/écrire/SKILL.md"),
      ),
    ).toBe(`https://github.com/Acme/skills/blob/${"a".repeat(40)}/skills/%C3%A9crire/SKILL.md`);
  });

  it("points at the page of the address at the file for a pack served from a directory", () => {
    // Nothing of a working tree is at a host: the page of the deployment is where a reader goes,
    // whatever the commit stands in for.
    const url = sourceFileUrl(
      { host: "local", owner: "Acme", name: "handbook" },
      "b".repeat(40),
      path("docs/écrire/a b.md"),
    );
    expect(url).toBe("/local/Acme/handbook?file=docs%2F%C3%A9crire%2Fa%20b.md");
    expect(localFileUrl({ owner: "Acme", name: "handbook" }, path("README.md"))).toBe(
      "/local/Acme/handbook?file=README.md",
    );
  });
});
