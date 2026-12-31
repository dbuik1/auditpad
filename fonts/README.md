# Bundled webfonts

The Workbench bundles its typefaces rather than loading them from a font
CDN. Two reasons:

1. **Offline.** The Workbench is routinely opened from a `file://` path with no
   network. A remote stylesheet meant the interface silently changed appearance
   in exactly the situation it is most used in.
2. **Privacy.** Every load told a third party that this auditor had opened the
   tool. An accessibility audit is client work; that request should not exist.

## Contents

| Family | Files | Licence |
|---|---|---|
| Atkinson Hyperlegible Next (variable, 200–800, roman) | `atkinson-hyperlegible-next-*.woff2` | SIL Open Font License 1.1 — `OFL-atkinsonhyperlegiblenext.txt` |
| DM Sans (variable, 300–700, roman) | `dm-sans-*.woff2` | SIL Open Font License 1.1 — `OFL-dmsans.txt` |
| JetBrains Mono (400 and 500) | `jetbrains-mono-*.woff2` | SIL Open Font License 1.1 — `OFL-jetbrainsmono.txt` |

Latin and Latin Extended subsets only. Other scripts are weight this
product cannot justify carrying; the font stack in `style.css` falls back
to the platform's own faces for anything outside those ranges. Roman faces
only: the suite sets no italics, so an italic face would never be drawn.

The body face of both products and of every hosted page is Atkinson
Hyperlegible Next. Nothing shipped sets DM Sans any more – not the
Workbench, the Scanner, the hosted pages or the release notes. It stays
only for the design records under `design/` that load it. The Scanner carries its own copies of the
files it uses (Atkinson Hyperlegible Next and JetBrains Mono) under
`extension/fonts/`, byte identical to these, because an extension package
can only load what it ships. `tests/js/smoke_offline_capability.js` fails
when either copy differs from the digests in `fonts.sha256`.

JetBrains Mono is a variable font, so weights 400 and 500 are served from one
file. The `@font-face` blocks name both weights against it deliberately — the
duplicate download was removed, not the weight distinction.

## Regenerating

`python tools/fetch_fonts.py` refetches from Google Fonts, keeps only the Latin
subsets, deduplicates identical files and rewrites `fonts.css`. Run it only
when a typeface is being changed deliberately.

Every file here is hash-pinned in `fonts.sha256`, `fonts.css` included: its
`unicode-range`, `font-display` and block order come from the upstream
stylesheet, so it is upstream content like the font bytes are. The script
downloads into a scratch directory, renders the stylesheet there and
compares both with that list; without `--refresh` nothing in this directory
is written at all, whether the digests match or not.
`python tools/fetch_fonts.py --refresh` accepts the new files and rewrites the
list — review that diff, and the licence texts, as carefully as the fonts.
`tests/js/smoke_offline_capability.js` checks the committed files in both
copies against the same list, so a font that changed without the manifest
fails the suite.

The SIL Open Font License requires the licence to travel with the fonts. `make_share_package.py`
includes this directory, so any distribution carries both licence files.
