# Auditpad suite package instructions

This folder contains the Auditpad Workbench – the browser audit workspace. The
Workbench writes the Word report and the accessibility statement itself, in
your browser. The command-line report and statement generators are in the
`tools` folder and run with Node.js. The Auditpad Scanner browser extension is in
the `extension` folder. Everything runs locally on your machine.

The `auditpad-workbench` package generates both Word documents in the same way.
The command-line route needs the `tools`, `vendor` and `report-kit` folders,
which travel here and in the `auditpad-report-kit` package.

`PACKAGE-MANIFEST.json` describes this package: what it contains (each file with
its checksum), the product versions, the licences that travel with it,
and the audit-file formats it understands.

## 1. Open the Workbench

Open the Workbench in one of two ways. Both copies generate the Word documents
in your browser.

**Double-click `index.html`.** Open this folder in File Explorer, then
double-click the file. The Workbench opens and the whole audit works.

**Serve this folder.** Open PowerShell, move into this package folder, and start
the web server built into Python:

```powershell
cd "C:\Users\YourName\Downloads\auditpad-suite-0.10.1"
python -m http.server 8000 --bind 127.0.0.1
```

The folder name carries the suite version, so a newer package will end
in a higher number.

Then open `http://localhost:8000` in your browser. Leave PowerShell running
while you work, and press Ctrl+C to stop the server afterwards. This route needs
Python, but installs nothing.

To send audits here from the Scanner, open the Scanner's **Settings** and enter
`http://localhost:8000` under **Workbench address**. You do this once. If you
serve the folder on another port, enter that address instead.

`--bind 127.0.0.1` keeps the server to this computer. Without it, anyone on the
same network can open every file in the folder. Keep exported audits and
screenshots in a folder of their own, outside this package folder, because the
server shares everything in the folder it serves.

The two copies keep separate saved audits, because the browser separates storage
by address. Stay in one copy for an audit. To move an audit across, export the
JSON and use **Tools › Open a file** in the other copy.

Use the Workbench to complete the audit.

## 2. Generate the Word report in your browser

This route needs nothing installed, and nothing is fetched from the internet.

1. Open the Workbench and load the audit.
2. Open **Final report**, then choose **Generate Word report** at its top.
3. Choose **Generate Word report** in the dialog.
4. Wait for the status line to report that the report is generated.

The generated Word file lands in your browser's downloads folder. Open it and
edit it as normal. The report uses the format chosen in the Workbench's report
details.

To put the report into your organisation's own Word template, choose **Use your
organisation’s template…** in the same dialog and pick the `.docx` file. The
Workbench checks it and keeps it in this browser only. If it names a problem,
make that change in Word, save the file, and choose it again. Open **Report
placement and fields** to choose where the report goes in the template and which
of the template's own fields Auditpad fills. The template and those choices stay
for the next report until you choose **Remove template**.

To build the accessibility statement instead, fill in the statement fields in
the Workbench's summary section. Then choose **Download Word statement** in the
statement's export actions.

## 3. Install Node.js

Use the command line when you prefer it to the browser. It produces the same
documents.

You only need to install Node.js once on a machine.

1. Download the LTS installer from https://nodejs.org and run it. Node.js 22
   or later works.
2. Open PowerShell and check the install:

```powershell
node --version
```

PowerShell prints the version, for example `v22.12.0`. If it says `node` is not
recognised, close PowerShell, open it again and run the check once more.

Nothing else is installed: the Word libraries the command line uses are in the
`vendor` folder.

## 4. Generate the Word report from the command line

In the Workbench, open **Final report**, then choose **Review and export**.
Export the JSON from the final audit review, and save the exported `.json`
file in this same folder.

In PowerShell, move into this package folder and run the generator. For example:

```powershell
cd "C:\Users\YourName\Downloads\auditpad-suite-0.10.1"
node tools\generate-report.js "your-export.json"
```

Replace `your-export.json` with the name of the JSON file exported from the
Workbench. If the filename contains spaces, keep the quotation marks.

The generated Word report is written to:

```text
report-kit\generated-reports\
```

Open the `.docx` file from that folder and edit it as normal. To write it
somewhere else, add the output path after the export's name.

The report uses the format chosen in the Workbench's report details. To
generate one report in another format without changing the audit, add
`--kit` and the format's id. The package ships one format,
`twelve-area`.

To put the report into your organisation's own Word template, add `--template`
and the template's file name:

```powershell
node tools\generate-report.js "your-export.json" --template "organisation-template.docx"
```

Mark where the report goes with a paragraph holding only `{{@body}}`. The
template's styles, headers and footers stay as they are.

### A report format your organisation keeps

A report format your organisation keeps in its own overlay folder is
generated by the same command. Point `FETTLE_OVERLAY` at the overlay folder
and name the format:

```powershell
$env:FETTLE_OVERLAY = "C:\path\to\overlay"
node tools\generate-report.js "your-export.json" --kit your-format-id
```

If the format is not found, the command lists the formats it can write.

## 5. Optional: Generate an accessibility statement from the command line

To build the statement Word document for the verification round, run:

```powershell
node tools\generate-statement.js "your-export.json"
```

Fill in the statement fields in the Workbench's summary section first; the
Workbench itself also downloads the statement as a Word file or a web page, or
copies its HTML.
Review the bracketed placeholders before sharing the statement.

## 6. Optional: Install Python for the converter and template tools

Converting an existing Word report and re-tagging the Word template still need
Python. Skip this section unless you use one of them.

1. Install Python 3.11 or later, and make sure Python is added to your PATH.
2. In PowerShell, from this package folder, install the pinned packages once:

```powershell
py -3 -m pip install --require-hashes -r report-kit\requirements.txt
```

## 7. Optional: Convert an existing Word report

If you have an existing Word report and want to make a best-effort JSON file for
testing or migration review, run:

```powershell
py -3 report-kit\word_report_to_json.py "existing report.docx" "converted-audit.json"
```

You can then import `converted-audit.json` into the Workbench using
**Tools › Open a file**. When a returned draft carries reviewers' comments, the JSON
also holds them under `reviewFeedback` – use **Import review feedback** in the
Workbench to attach them to your current audit.

Check the imported answers, page scopes, screenshots and follow-up items before
using converted data for current report work.

## 8. Optional: Re-tag the Word template

The included `report-kit\report_template_tagged.docx` is the template the
command line writes the report on. It is generated from the included master,
`report-kit\report_template_master.docx`, which is written for Auditpad against
WCAG 2.2 rather than taken from any organisation's own report document. If the
master Word template changes, create a new tagged template with:

```powershell
py -3 report-kit\make_tagged_template.py
```

Optional input and output paths can be supplied when you need to tag a different
reviewed master. Keep `report_template_tagged.docx` in the `report-kit` folder;
the command line reads it from there.

## Troubleshooting

- If the served Workbench shows no audit, the audit is saved in the other copy.
  Export the JSON there, then use **Tools › Open a file** in the served copy.
- If the server does not start because the address is in use, run
  `python -m http.server 8001 --bind 127.0.0.1` and open `http://localhost:8001`
  instead.
- Run PowerShell commands from the package folder, not from `Downloads` or your
  home folder.
- Keep exported audit JSON in a folder of its own, outside this package folder,
  and leave the `tools`, `report-kit` and `vendor` folders' contents together as
  shipped.
- If the Workbench refuses your organisation's template, the message names the
  change to make. Make it in Word, save the file, and choose it again; the
  template already in use stays until then.
- If a path or filename contains spaces, wrap it in quotation marks.
- If PowerShell says `node` is not recognised, install Node.js from
  https://nodejs.org, then open a new PowerShell window.
- If converting a Word report fails because packages are missing, run
  `py -3 -m pip install --require-hashes -r report-kit\requirements.txt` again.

## Optional Scanner installation

The Scanner isn't in the Chrome Web Store yet, so load it by hand. It won't
update by itself.

Extract the suite zip. Open
`chrome://extensions` or `edge://extensions`, enable **Developer mode**
and choose **Load unpacked**. Select the suite's `extension` folder,
which contains `manifest.json`. Leave **Developer mode** on afterwards.
Chrome switches an unpacked Scanner off without it.

If you already use an unpacked Scanner, export your findings with
**Export as JSON** first. Follow **Update an unpacked copy** in
`extension/README.md`. Keep the same browser profile and copy the new
Scanner files into the original folder. Choose **Reload** on the existing
Scanner. Loading a different folder creates a separate extension with
empty storage. Check your previous audit is there before removing anything.
