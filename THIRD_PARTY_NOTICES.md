# Third-party notices

Auditpad's own code is released under the MIT License (see `LICENSE`). This repository also
carries and redistributes the third-party components below.
Each keeps its own licence; the file named beside it holds the licence
text that travels with it. `docs/DEPENDENCIES.md` records every pin, digest
and refresh procedure.

## Shipped with the Scanner and the Workbench

### axe-core 4.14.1

- Licence: Mozilla Public License 2.0 (MPL-2.0).
- Files: `extension/vendor/axe.min.js`, unmodified, with its licence header
  intact. Pinned by `extension/vendor/axe-core.txt`.
- Licence text: `extension/vendor/AXE-CORE-LICENSE.txt`.
- Source: the `v4.14.1` tag of https://github.com/dequelabs/axe-core, also
  published on npm as `axe-core@4.14.1`
  (https://www.npmjs.com/package/axe-core). Auditpad does not modify it, so
  that source is the source of the copy shipped here.

### franc-all 7.2.0, trigram-utils 2.0.1, n-gram 2.0.2, collapse-white-space 2.1.0

- Licence: MIT License (MIT), each package.
- Files: `extension/vendor/franc.js`, bundled from the four packages by
  `tools/build-franc.js`.
- Licence text and copyright notices: `extension/vendor/FRANC-LICENSE.txt`.
- Source: https://github.com/wooorm/franc,
  https://github.com/wooorm/trigram-utils, https://github.com/words/n-gram
  and https://github.com/wooorm/collapse-white-space.

### Web Content Accessibility Guidelines (WCAG) 2.2 text

- Licence: the W3C Recommendation of 2024-12-12 is used under the W3C
  Document License (https://www.w3.org/copyright/document-license-2023/);
  the Understanding documents under the W3C Software and Document License
  (https://www.w3.org/copyright/software-license/).
- Files: `vendor/wcag-sources.js` and its Scanner copy
  `extension/vendor/wcag-sources.js`, which carry the W3C copyright notice
  in their header. Pinned by `vendor/wcag-sources.txt`.
- Source: https://www.w3.org/TR/2024/REC-WCAG22-20241212/ and
  https://www.w3.org/WAI/WCAG22/Understanding/.

### Atkinson Hyperlegible Next, DM Sans and JetBrains Mono webfonts

- Licence: SIL Open Font License 1.1 (OFL-1.1).
- Files: the `.woff2` files in `fonts/`, pinned by `fonts/fonts.sha256`.
- Licence text and copyright notices: `fonts/OFL-atkinsonhyperlegiblenext.txt`
  (Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors),
  `fonts/OFL-dmsans.txt` (Copyright 2014 The DM Sans Project Authors) and
  `fonts/OFL-jetbrainsmono.txt` (Copyright 2020 The JetBrains Mono Project
  Authors).
- Source: https://github.com/googlefonts/atkinson-hyperlegible-next,
  https://github.com/googlefonts/dm-fonts and
  https://github.com/JetBrains/JetBrainsMono.

### gitleaks 8.28.0 rules

- Licence: MIT License (MIT).
- Files: `workbench-key-formats.js`, whose first list is rewritten from the
  default rules in `config/gitleaks.toml`.
- Licence text and copyright notice: the header of
  `workbench-key-formats.js` (Copyright (c) 2019 Zachary Rice).
- Source: the `v8.28.0` tag of https://github.com/gitleaks/gitleaks.

### Lucide icons

- Licence: ISC License; the glyphs derived from the Feather project are under
  the MIT License.
- Files: the glyph drawings written into `script.js`, `workbench-find.js`,
  `index.html` and the icon masks in `style.css`, and in the Scanner the glyph
  table in `extension/sidepanel/sidepanel.js` that draws the side panel's
  icons, the move glyph in `extension/content/card.js`, and the chevron mask in
  `extension/sidepanel/sidepanel.css`. They
  are Lucide's own paths, drawn with a 1.75 stroke.
- Licence text and copyright notices: `vendor/lucide/LUCIDE-LICENSE.txt`,
  copied unchanged from the release, and its copy in the Scanner,
  `extension/vendor/LUCIDE-LICENSE.txt`.
- Source: https://github.com/lucide-icons/lucide.

### PizZip 3.3.0, docxtemplater 3.71.1, pako 2.1.0 and @xmldom/xmldom 0.9.12

- Licence: PizZip and docxtemplater are each offered under the MIT License or the
  GNU General Public License v3.0 (GPL-3.0); Auditpad takes both under the MIT License. pako, bundled inside PizZip's browser build,
  is released under the MIT License and the zlib License (MIT AND Zlib). @xmldom/xmldom is released under the MIT License.
- Files: `vendor/docx/pizzip.min.js` and `vendor/docx/docxtemplater.min.js`,
  the releases' own browser builds, unmodified; `vendor/docx/xmldom/`, the
  @xmldom/xmldom release's `lib/` files, unmodified, used under Node only:
  the command-line generators in `tools/` load all of them, and the
  `auditpad-report-kit` and `auditpad-suite` packages ship them with their
  licence texts. Pinned by `vendor/docx-libraries.txt`.
- Licence text and copyright notices: `vendor/docx/PIZZIP-LICENSE.txt`,
  `vendor/docx/DOCXTEMPLATER-LICENSE.txt`, `vendor/docx/PAKO-LICENSE.txt`
  with `vendor/docx/pizzip.min.js.LICENSE.txt`, and
  `vendor/docx/xmldom/XMLDOM-LICENSE.txt`.
- Source: the npm releases `pizzip@3.3.0`, `docxtemplater@3.71.1`,
  `pako@2.1.0` and `@xmldom/xmldom@0.9.12`
  (https://github.com/open-xml-templating/pizzip,
  https://github.com/open-xml-templating/docxtemplater,
  https://github.com/nodeca/pako and https://github.com/xmldom/xmldom).

## Installed for the Python report tools

The report kit's Python tools – the reference generators, the Word report
converter and the template re-tagger – install their packages with pip
from `report-kit/requirements.txt`; nothing from them is committed or
shipped.

## Development only

The test toolchain in `package.json` is installed with `npm ci` for
running the smokes and is never shipped in the Scanner, the Workbench or
any package:

- jsdom 30.0.0 – MIT License (MIT) – https://github.com/jsdom/jsdom
- @puppeteer/browsers 3.1.0 – Apache License 2.0 (Apache-2.0) –
  https://github.com/puppeteer/puppeteer
