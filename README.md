# Auditpad

Auditpad is a free set of tools for auditing a website against WCAG 2.2 AA. Test
sample pages in the Scanner, then import what you found into the Workbench to
write a Word report and an accessibility statement.

- [Open the Workbench](https://auditpad.org/workbench/)
- [Install the Scanner](extension/README.md)
- [Read the privacy policy](https://auditpad.org/workbench/privacy/)

You don't need an account, and audits are stored in your own browser.

## What it does

Auditpad has two parts. The Workbench works without the Scanner, and the Scanner
works without the Workbench.

**The Scanner** is an extension for Chrome and Edge, version 116 or later. In a
panel beside the page you are testing, you can:

- build a sample of pages, then scan them all with
  [axe-core](https://github.com/dequelabs/axe-core)
- work through the manual checks one at a time, with instructions and tools
  for tab order, headings, zoom, contrast and names
- record a problem where you find it, with a screenshot
- export the audit and its evidence as one JSON file

**The Workbench** is a web page that turns that evidence into documents. You
enter the page, the issue and the fix, and it handles the layout. It produces:

- a Word or HTML report, with
  [your organisation's own Word template](docs/REPORT_GENERATOR.md) if it has one
- an accessibility statement
- a findings list for a spreadsheet
- an accessibility conformance report (ACR)
- results in EARL, a standard format that other testing tools can read

## What it doesn't do

A clean scan does not mean a website is accessible. Automated rules find only
some WCAG failures, and many criteria need a person to judge them. Auditpad asks
those questions and records your answers. It never decides for you that a page
conforms.

## Get started

1. [Open the Workbench](https://auditpad.org/workbench/) and take the tutorial.
   It uses a practice website with faults put there for you to find.
2. If you want the Scanner, download it from the
   [latest release](https://github.com/dbuik1/auditpad/releases/latest), then
   [install it by hand](extension/README.md). It's an early version and isn't
   listed in the Chrome Web Store yet.
3. Open a page you want to test, then open the Scanner from the toolbar.
4. When you finish testing, choose **Send to Workbench tab**. You can also
   choose **Export as JSON**, then open **Tools** › **Import Scanner findings**
   in the Workbench and pick the file.
5. In the Workbench, go to **Final report** to download the Word report. The
   other formats are under **More formats**.

If you can't install extensions, use the **Guided** tab in the Workbench. It
takes you through the whole audit, and you record what you find by hand. If
your IT team has to approve the Scanner, send them the
[guide for IT teams](docs/IT_ALLOW_LISTING.md).

To use the Workbench offline, select **Code** › **Download ZIP** on GitHub,
extract the zip and open `index.html`.

## Your data

Auditpad sends nothing to its developer and has no analytics. The Workbench keeps
audits in your browser's storage, so clearing the site's data deletes them. Use
**Back up now** to save a copy as a file.

The Scanner asks for access to all websites because it can't know in advance
which site you will test. It scans when you ask it to, or as you browse while
you have recording turned on. When it starts, it also clears any marks an
earlier version left on open pages.

AI help is optional and starts switched off. If you turn it on, parts of an
audit go to the AI service you choose, and that service may charge you. Each
feature shows what it sends before you turn it on.

The [guide for IT teams](docs/IT_ALLOW_LISTING.md) lists the permissions,
network requests and storage.

## What hasn't been tested

- Auditpad has not had a full accessibility audit of its own.
- Nobody has recorded a test of it with a screen reader.
- The Workbench's keyboard and focus tests run on a simulated page, not in a
  real browser.
- No test measures the Workbench at 400% zoom.
- The Scanner is tested on recent versions of Chrome, not on version 116 and
  not by hand in Edge. Updating it from one store version to the next hasn't
  been tried.

These faults are known:

- If you add a finding before an audit's first scan, a later retest can show it
  as checked again when it wasn't. Check that finding yourself.
- If you scroll inside a frame from another website while the Scanner takes its
  picture, the picture can show the wrong part of the frame. The same can happen
  in any frame if the element is inside a shadow root. Look at the picture, and
  take it again if it's wrong.
- You can lose work this way: if two page states on one page have very long
  names that differ only near the end, the Workbench can treat them as one and
  leave out the second scan's record. The Scanner's own file still has it. Keep
  page state names short and different near the start.
- If you rename a page state, fix one of its failures and then open an older
  Scanner file, that failure comes back under the old name. Open Scanner files
  oldest first. If you opened an older one late, check the page state names and
  any failures that came back.
- If two pages have exactly the same picture and one of the findings moved to
  another page state, the Workbench can leave out which state that picture
  shows. Check the picture's description before you send the report.

The [accessibility statement](https://auditpad.org/workbench/accessibility/) says
what has been tested in the Workbench. It doesn't cover the Scanner.

If something in either part gets in your way, please
[open an issue](https://github.com/dbuik1/auditpad/issues/new/choose).

## Contributing

Auditpad has one maintainer, so please open an issue before you write a new
feature. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and what is
likely to be merged. Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

Organisations can add their own questions, wording and templates without
changing the code. See [question packs](docs/QUESTION_PACKS.md) and
[profiles](docs/PROFILES.md).

## Licence

Auditpad is released under the [MIT License](LICENSE). axe-core stays under the
Mozilla Public License 2.0, and the bundled fonts under the SIL Open Font
License 1.1. [Third-party notices](THIRD_PARTY_NOTICES.md) lists every
component and its source.
