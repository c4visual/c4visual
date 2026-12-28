// Files inside a dependency whose license differs from the package's own (ADR-0027; the BPMN
// icon font in bpmn-js per ADR-0019).
//
// `pnpm licenses list` reports one license per package, so a file under another license inside a
// package is invisible to it. Each such file we ship is named here: check-licenses.mjs reports it
// as a named exception and fails when the file is no longer where the entry says (an upgrade moved
// or dropped it, so the entry and its attribution need a review), and third-party-notices.mjs
// prints the attribution under the package. Another file needs a reviewed entry and a decision.
// The web build fails on a shipped font file that is neither IBM Plex nor named here
// (apps/web/vite-plugins/font-license-guard.ts).
// Tests: scripts/check-licenses.test.mjs, scripts/third-party-notices.test.mjs,
// apps/web/test/font-license-guard.test.ts.

import { readFileSync } from "node:fs";

/**
 * @typedef {object} EmbeddedFile
 * @property {string} package Exact package name.
 * @property {string} file The file's path inside the package folder, with forward slashes.
 * @property {string} license SPDX id of the file's license.
 * @property {string} reason The decision that allows it.
 * @property {string} [sha256] The very file the decision was made for; another one fails the check.
 * @property {string[]} attribution Lines the third-party notices print for the file.
 */

/**
 * The license file of bpmn-io/bpmn-font (OFL-1.1), whose font files bpmn-js copies into its
 * `dist/assets/bpmn-font/font/`; bpmn-js's own LICENSE does not name them.
 */
const BPMN_FONT_LICENSE = `Copyright (c) 2014-present, Camunda Services GmbH

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.`;

/** The BPMN icon font in bpmn-js (ADR-0019): one entry per format, one attribution. */
const BPMN_FONT_FILES = ["bpmn.eot", "bpmn.svg", "bpmn.ttf", "bpmn.woff", "bpmn.woff2"];

const BPMN_FONT_ATTRIBUTION = Object.freeze([
  "The package contains the BPMN icon font of bpmn-font (bpmn.eot, bpmn.svg, bpmn.ttf, bpmn.woff,",
  "bpmn.woff2), which bpmn-js copies into dist/assets/bpmn-font/font/. The C4visual web app serves",
  "the files unmodified; the build only adds a content hash to their file names (assets/bpmn-*).",
  "The app's stylesheet also contains bpmn-font's stylesheet (dist/assets/bpmn-font/css/bpmn.css:",
  "the @font-face rule and the bpmn-icon-* classes), not edited; the build points its url()s at",
  "the hashed font files and minifies it. It is part of the same Font Software and license.",
  "Source: https://github.com/bpmn-io/bpmn-font",
  "",
  ...BPMN_FONT_LICENSE.split("\n"),
]);

/** What is in the native library of `onnxruntime-node`, looked up in its version's `cmake/deps.txt`, its notices and the library itself. */
const ONNX_RUNTIME = JSON.parse(
  readFileSync(
    new URL("../apps/knowledge/licences/onnxruntime/parts.json", import.meta.url),
    "utf8",
  ),
);
const EIGEN = ONNX_RUNTIME.parts.find(({ name }) => name === "eigen");

/** @type {readonly EmbeddedFile[]} */
export const EMBEDDED_FILES = Object.freeze([
  {
    package: "monaco-editor",
    file: "esm/vs/base/browser/ui/codicons/codicon/codicon.ttf",
    license: "CC-BY-4.0",
    reason:
      "ADR-0027: Monaco's unmodified codicon font file, attributed in the third-party notices",
    attribution: [
      "The package contains the Codicons icon font (codicon.ttf). The C4visual web app serves",
      "it unmodified; the build only adds a content hash to its file name (assets/codicon-*.ttf).",
      "",
      "Codicons, Copyright (c) Microsoft Corporation and contributors.",
      "Source: https://github.com/microsoft/vscode-codicons",
      "Licensed under the Creative Commons Attribution 4.0 International Public License",
      "(CC-BY-4.0): https://creativecommons.org/licenses/by/4.0/legalcode",
      "The licensor offers the font as-is and makes no representations or warranties of any kind",
      "concerning it (Section 5 of the license).",
    ],
  },
  // Its other parts: apps/knowledge/licences/onnxruntime/. The checksum is there so that no new version of the library passes before
  // somebody has looked at its parts and notices again (docs/process/dependencies.md).
  ...Object.entries(ONNX_RUNTIME.libraries).map(([arch, sha256]) => ({
    package: "onnxruntime-node",
    file: `bin/napi-v6/linux/${arch}/libonnxruntime.so.1`,
    license: EIGEN.license,
    sha256,
    reason:
      "ADR-0054: Eigen inside the unmodified library of ONNX Runtime, in the knowledge container's image only",
    attribution: [
      "The library contains parts of Eigen, compiled by the maker of ONNX Runtime. C4visual ships the",
      "library unmodified, and only in the image of the knowledge container.",
      "Eigen is under the Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/; its text is in",
      "licences/onnxruntime/ThirdPartyNotices.txt). Its source code, in the version ONNX Runtime",
      `${ONNX_RUNTIME.version} is built with, is available free of charge at`,
      `${EIGEN.source}/tree/${EIGEN.version}`,
      "The other parts found in the library:",
      ...ONNX_RUNTIME.parts
        .filter((part) => part !== EIGEN && part.in.includes(arch))
        .map(
          ({ name, version, license, source }) =>
            `  ${name}${version ? ` ${version}` : ""} (${license}): ${source}`,
        ),
    ],
  })),
  ...BPMN_FONT_FILES.map((name) => ({
    package: "bpmn-js",
    file: `dist/assets/bpmn-font/font/${name}`,
    license: "OFL-1.1",
    reason: "ADR-0019: the BPMN icon font in bpmn-js, unmodified font files under OFL-1.1 (#449)",
    attribution: BPMN_FONT_ATTRIBUTION,
  })),
]);

/** The entries for `name`, the package's name. */
export function embeddedFilesOf(name) {
  return EMBEDDED_FILES.filter((entry) => entry.package === name);
}
