# Developer tools

The local development server, the quicker ways to run the smoke suite,
and the command-line tools for writing examples and AI evaluation. They
run from a checkout of this repository;
see `CONTRIBUTING.md` for setting one up. Everything they read or write
from real audits stays under `local/`, which git ignores.

## Developing locally

```
python tools/dev_server.py                # http://127.0.0.1:8000/?launch=…
python tools/dev_server.py --neutral      # neutral defaults, no team pack
python tools/dev_server.py --no-ai-proxy  # AI calls go straight to the service
```

The development server serves the checkout on this machine only. Each
reload reads the team documents afresh when an input manifest is available.
Use `--manifest <file>` to select one. The paths are relative to the
manifest's folder. The server serves the documents without a passphrase
and leaves `index.html` untouched. For AI
assistance without the AI passphrase, put a `local/ai-config.json` in the
format `tools/encrypt-ai-config.js` reads (`format`, `version`, `baseUrl`,
`model`, optional `visionModel`, `features`, `contextOptions`) and set the
key in `FETTLE_AI_KEY`, the variable the other AI tools read
(`FETTLE_DEV_AI_KEY` and `OPENROUTER_API_KEY` are read after it).
`local/` is ignored by git; the key is never printed. To choose the models
AI settings lists, add an optional `models` array of
`{ "id", "label", "note", "vision" }` entries; without it the list is read
from the service. With AI configured, the page's AI calls go through the
server's own `/__fettle-ai` forwarding route to the configured `baseUrl`
only, and the server adds the key on the way out, so the page never holds
it. `--no-ai-proxy` sends the calls straight from the page instead, which
puts the key in the page. While the server holds a key, the address it
prints carries a one-time launch code: open that whole address once, and
the browser that opened it keeps the Workbench and the forwarding route
for as long as it stays open. Any other browser, or the same address
opened again, is refused; start the server again for a new address.
`--port` picks another port.

## Running part of the smoke suite

`node tests/run_all.js --python` runs every smoke. Before a commit, run
the smokes your change can reach: `--changed --python` picks them. Two
options run fewer than the whole suite. The commands are
the same in PowerShell, Command Prompt and a Linux or macOS shell:

```
node tests/run_all.js --lane unit                 # smokes that build no DOM: seconds
node tests/run_all.js --lane unit,dom             # add the jsdom smokes and Workbench boots
node tests/run_all.js --changed                   # only the smokes your changes reach
node tests/run_all.js --changed --lane unit,dom   # both together
node tests/run_all.js --changed --python          # include the Python smokes
node tests/run_all.js --changed --base origin/master
```

**Lanes.** Each smoke belongs to one lane, read from its source:

- `unit` – JavaScript that never loads jsdom: pure modules and checks
  that read source text.
- `dom` – JavaScript that loads jsdom, directly or through a test helper,
  including every Workbench boot.
- `browser` – JavaScript that drives a test build of Chromium or Chrome for Testing.
- `python` – every Python smoke.

`--lane` takes one lane or a comma-separated list, and can be repeated.
`--python` adds the `python` lane. `--no-browser` still drops every smoke
that needs a browser, including the Python one.

**Changed files.** `--changed` compares the working tree with the point
where the branch left `master` (or `main`), so it counts commits on the
branch, staged and unstaged edits, and new files git does not ignore.
`--base <ref>` compares with another branch, tag or commit instead. It
needs `git` on `PATH`; on Windows that is Git for Windows.

A smoke runs when it, or a test helper it requires, names a changed file
or a file that loads the changed one. Loading means a `<script src>`, a
worker's `importScripts`, a `require`, a Python `import`, or a quoted
path such as a manifest entry. For example, a change to
`workbench-utils.js` reaches every Workbench boot, because
`index.html` loads it and the boot helper reads `index.html`. Smokes
that walk a folder or list the repository run on every change. Python
smokes run only with `--python` or `--lane python`; without it the
runner tells you how many it skipped.

The runner prints which base it used and how many smokes it chose. It
runs the whole suite instead, and says why, when:

- a changed code file is read by no smoke this way;
- the runner, its smoke discovery or selection rules, `tools/fettle-overlay.js`,
  `package.json`, `package-lock.json` or `report-kit/requirements.txt` changed;
- git cannot find the base or list the changes.

A changed Markdown or text file that no smoke names runs only the
folder-walking smokes. See `tests/js/helpers/smoke-discovery.js` for how
the runner finds smokes and `tests/js/helpers/smoke-selection.js` for
how it selects them.

**Source text that moves.** A smoke that reads one function's source
reads it with `functionSource(name, realm)` or `functionBlock(name,
realm)` from `tests/js/helpers/source-text.js`. These find the function
in whichever file of the realm declares it, so moving a function out of
`script.js` into a module does not break the smoke. The realms are
`workbench` (the scripts `index.html` loads), `scanner-panel`,
`scanner-worker` and `scanner-content`. A function declared in two files
of one realm is reported as an error.

**Test browser.** The runner looks for Playwright's Chromium or a system
Chromium, and tries to install Playwright's if it finds neither. Set
`A11Y_SMOKE_BROWSER` to the path of a test build to choose one. Set
`A11Y_SMOKE_REQUIRE_BROWSER=1` to treat skipped browser smokes as failures.

**Python.** The runner uses `FETTLE_PYTHON` if it is set, then the active
virtual environment. Otherwise it tries `python`, `py -3` and `python3` on
Windows, or `python3` and `python` elsewhere.

```
$env:FETTLE_PYTHON = "C:\Path\To\python.exe"      # PowerShell
export FETTLE_PYTHON=/path/to/python              # Linux or macOS
```

If the runner can't start its child processes, run the smoke directly:
`node tests/js/smoke_<name>.js`, `node extension/tests/smoke_<name>.js` or
`python tests/python/smoke_<name>.py`.

## Measuring how fast the Workbench responds

```
node tools/workbench-benchmark.js                    # every action, 1x and 4x CPU
node tools/workbench-benchmark.js --only tools,expand --runs 5
node tools/workbench-benchmark.js --rates 4 --json before.json
node tools/workbench-benchmark.js --only expand --rates 4 --profile
node tools/workbench-benchmark.js --list
```

The benchmark imports a large audit into a headless Chromium: the sample
audit in `tests/fixtures/` grown to 20 pages and 150 findings, each with
its own screenshot. It then performs about 25 common actions with real
mouse and keyboard input, such as opening Tools, Expand all, answering
a check, opening Find and switching modes. For each action it prints the
median over several runs of the time from input to the next paint, the
longest task the action caused, and the main thread's blocking time. It
runs once at normal speed and once with the CPU slowed four times, which
stands in for a slower computer. It finds a browser the way the browser
smokes do.

`--profile` runs each action once and lists where the time went: the
script functions with the most self time, and the browser's time on
style, layout and paint. Find the cause this way before changing code,
and run the benchmark before and after any change to how the Workbench
refreshes.

Timings depend on the machine, so the benchmark checks nothing and is not
part of the smoke suite. Compare figures from the same machine.

## Redacting a report for writing examples

`tools/redact_report.py` turns the text of a finished audit report into
text that can be kept as a writing example. The quickest way to use it is
the paste-in page. In PowerShell:

```
$env:FETTLE_AI_KEY = Read-Host "key" -MaskInput
python tools/redact_report.py --serve --base-url <address>
```

`-MaskInput` needs PowerShell 7 or later. In Windows PowerShell 5.1, read
the key as a secure string instead:

```
$s = Read-Host "key" -AsSecureString
$env:FETTLE_AI_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
```

On Linux or macOS, `read -rs FETTLE_AI_KEY && export FETTLE_AI_KEY`
reads it without echoing. The key stays in the environment of that
terminal only; `Remove-Item Env:FETTLE_AI_KEY` (or `unset
FETTLE_AI_KEY`) clears it when you are done. The other tools below
read the key the same way.

The command prints the page's address and opens it in the default
browser. Paste the text into **Text to redact**, select **Redact**, then
**Copy redacted text**. While it runs the page shows which section is
with the model, and **Stop** cancels. Press Ctrl+C in the terminal when
finished.

- **Names to always replace** and **Names to keep as written** take
  comma-separated names. `Northgate Council = Organisation` chooses the
  placeholder for a name; the categories are Organisation, Service,
  Person, Place, Page and Detail.
- **AI service** shows the service address the command was started with
  and holds the model, chosen from the service's own list. The key and the
  text go to that address only; to use another service, start the command
  again with another `--base-url`. `--model <name>` selects the model in
  advance.
- With **Use the AI model to find names** cleared, only patterns and the
  listed names are replaced and nothing is sent. This is also how the
  page works when `FETTLE_AI_KEY` is not set, and no `--base-url` is
  needed then.
- Beneath the result, **Replaced** lists each original beside its
  placeholder, with any the model was unsure of marked, and **Kept as
  written** lists what was left alone. Names the model missed are still
  in the text, so read it before using it. The Replaced list holds the
  original names.
- Several documents can go in one paste. A line of three or more dashes,
  equals signs or asterisks on its own starts a new document, and without
  any such line a title that recurs – such as "Accessibility statement
  for …" opening each one – does. The page says how many documents it
  found and lists them; **Merge with document N** removes a boundary,
  **Split before line containing** adds one, and **Add another
  document** puts a separator line at the end ready for the next paste.
  **Redact** handles them as one job with one mapping, so a name gets
  the same placeholder in every document, and each document gets its own
  **Copy 1**, **Copy 2**… button beside **Copy all**.
- Nothing is saved unless you select **Save all to local/exemplars**,
  under **Save as files**. It writes each document as
  `local/exemplars/<subfolder>/<prefix>-01.redacted.md` and upwards
  (`statements` and `statement` by default), never replaces a file, and
  refuses a subfolder or prefix that would leave `local/exemplars`. The
  files hold the redacted text only.
- The mapping of originals to placeholders is never written by the page.
  It is held in memory until the command stops, so later pastes read the
  same way; **Start a new mapping** forgets it.
- The page is served on `127.0.0.1` only and talks only to the command;
  the command makes the requests to the service. The key is never sent to
  the page. The printed address carries a one-time launch code and opens
  the page once, in the browser that uses it first; to open the page in
  another browser, start the command again. `--port <number>` fixes the
  port and `--no-open` leaves the browser closed, so open the printed
  address yourself.

To work from a file instead:

```
python tools/redact_report.py report.docx --no-ai
python tools/redact_report.py report.docx --base-url <address> --model <name>
python tools/redact_report.py --list-models --base-url <address>
```

The command reads a `.docx`, `.txt`, `.md` or
Workbench export `.json` (or `-` for standard input) and never modifies
it. Web addresses, email addresses and telephone numbers are replaced by
pattern, then every term in `local/redaction-terms.txt` (one
`term = Category` or bare term per line). Unless `--no-ai` is given, the
result of that step – never the original – is sent in chunks to the named
OpenAI-compatible service, which only lists the identifying strings that
remain; the command checks each one against the text and makes the
replacement itself.

The model is asked for a plain list, one `category: exact text` per line,
and for an answer without a thinking step. `--reply-format json_schema`
(or `json_object`, or `none`) asks for a JSON reply instead, and
`--thinking` lets a reasoning model think first. These apply to the page
as well.

The Workbench page carries the same pattern step, terms-file format,
placeholders, mapping format and survivor check as `workbench-redaction.js`,
with a rule-based name step where this command has its model step, so a
mapping made in either one carries on in the other.
`tests/python/smoke_workbench_redaction_parity.py` runs both on the same
invented text; a change to a pattern, a placeholder or the mapping here
needs the same change there.

The Workbench page "Prepare audits for training", opened from All audits, uses
`workbench-redaction.js` on a person's saved audit files, and saves the
mapping in this format. This command is not involved.

To reject a single redaction, put it on the keep list: a terms-file line
`term = keep`, or `--keep "<text>"`, which may be repeated. The model
step and the saved mapping then leave that string as written, and the
summary lists it as kept. Web addresses, email addresses and telephone
numbers are still replaced by pattern.

Its safety rules, the first three of which hold for the page too:

- The key comes from `FETTLE_AI_KEY`. It is refused on the command line
  and never printed.
- The key and the text travel over https. Plain http is accepted only for
  a loopback address (`127.0.0.1`, `localhost` or `[::1]`), where a local
  model listens; for any other host the command stops and sends nothing.
- One test request confirms the model answers, and the host and model are
  named, before any document text is sent.
- With a file, a summary and a diff are shown first. Nothing is written until the
  prompt is answered with yes. Answering `e` writes nothing and prints
  where the terms file is and how to add a keep line. `--yes` answers the
  prompt for scripted use and `--dry-run` never writes. `--diff-file` writes the diff to a file under
  `local/` for review instead of printing it.
- The redacted text goes to `local/exemplars/<name>.redacted.md`.
  `--out-dir`, `--map` and `--diff-file` are refused unless they resolve
  inside `local/`.
- `local/redaction-map.json` keeps each original beside its placeholder,
  so later files from the same client read the same way. It is the key to
  undoing the redaction: back it up outside the repository and never
  share it alongside the redacted text. `--fresh-map` starts a new one
  and keeps the earlier file under another name.
- After writing, the output is searched for every original in the mapping
  and for address patterns. A survivor fails the run; add the surviving
  wording to the terms file and run it again.

Redaction lowers the risk and does not remove it: read the diff or the
page's result, and treat it as client-derived text that stays under
`local/`.

## Scoring exported AI feedback

```
node tools/score_feedback.js local/<exported-feedback>.json
```

Both products keep the auditor's feedback on AI results on their own
machine, and AI settings exports it, under **Feedback**, as a JSON file.
`tools/score_feedback.js` reads one exported file and prints, per feature,
per prompt version, per writing style, per writing mode, per coach note
kind, per grounding mode and, for image readings, per image purpose, kind of finding, way the image was obtained and reason given for **Not right**: results shown, results rated, **Useful** and
**Not right**, precision among the rated, results left unrated,
abstentions, how many were accepted, dismissed or edited afterwards, and
how many the reply check repaired to the house style. Prompt versions restarted
at 1 for the first public release, so a rating saved since then is listed as
`v1 (release)` and one saved before it as plain `v1`. It prints counts and ratios only, never a record's text, and
opens no network connection. The exported file holds audit content: keep
it under `local/`, which git ignores, and never commit it.

## Scoring AI drafts against gold items

```
node tools/eval_ai_gold.js --base-url <address> --model <name> --style neutral
node tools/eval_ai_gold.js --base-url <address> --model <name> --style pack
node tools/eval_ai_gold.js --base-url <address> --model <name> --mode proofread
```

`tools/eval_ai_gold.js` reads gold items for every writing feature that
follows the AI writing style, in the Workbench and the Scanner, from
`local/gold`, builds each request through the same assembly the products
use, asks the service for a draft, and scores it against the human wording
in the item: whether the reply passed the feature's own check, how far it
follows the writing style's directives, how many house-style issues and
breaches of the style's limits it held before repair, its length against
the human wording, and word, word-pair and longest-sequence F1 computed on
the machine. A summary is read whole, entry keys included. `--style
neutral` scores the built-in writing style and `--style pack` the team's AI
writing style document from the input manifest. Use `--style-doc <file>`
to compare another writing style.
`--mode house-style` (the default) or `--mode proofread` names the writing
mode: under `proofread` the drafting features' items are counted and not
sent, and a feature with a proofread variant is asked for it. A gold item's
`tags.scope` picks a feature's variant otherwise. `--feature` and `--limit`
narrow a run.

- Every gold item is sent to the service named by `--base-url`. Use a
  service you control.
- The key comes from the `FETTLE_AI_KEY` environment variable. It is never
  taken from the command line and never printed.
- Plain `http` is accepted only for a service on this machine.
- The report holds item ids and numbers only, and is written under
  `local/eval/` unless `--out` names another path inside `local/`. Nothing
  printed or written carries a word of a gold item or of a draft.

## Scoring the alt-text image reading

```
node tools/eval_alt_vision.js --base-url <address> --models <name>,<name>
node tools/eval_alt_vision.js --base-url <address> --models <name> --set private --dir local/alt-vision
```

`tools/eval_alt_vision.js` builds each item's page, gathers its image and
the words around it with the Scanner's own code, sends the image and that
context through the Scanner's own request, and scores the readings: the
precision of the readings that would show, with its 95% interval, recall,
coverage, abstention, confidently wrong readings, purpose accuracy, decoys
shown, precision for each subgroup, agreement across `--repeats`, tokens
and time. An empty alt on a captioned image is counted on its own. The
gate passes when the lower end of the precision interval reaches
`--threshold` (0.90 by default), and the passing model with the highest
lower end is named; until one passes, the reading stays experimental.
`--variant no-context` sends the image without its page context, to
measure what the context adds.

- `--set public` (the default) reads the invented development set in
  `tests/fixtures/alt-vision/`, drawing its images on the machine. Those
  images and pages are sent to the service.
- `--set private` reads the gate set from a folder git ignores or one
  outside the repository. The folder's `client-services.json` lists the
  approved services under `approvedHosts`, and any other service is
  refused before anything is read. Its report holds totals only.
- The key comes from `FETTLE_AI_KEY`, never from the command line. Plain
  `http` is accepted only for a service on this machine. The report is
  written under `local/eval/`.
