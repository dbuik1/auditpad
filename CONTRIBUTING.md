# Contributing to Auditpad

Bug reports are the most useful thing you can send, above all if you audit
websites for a living or use assistive technology.

One person maintains Auditpad alongside other work. Reviews can be slow, and a
good pull request may still be turned down because it adds something that then
has to be looked after.

## Never commit client data

Nothing from a real audit belongs in this repository, an issue or a pull
request. That means no exports, reports, screenshots, site addresses, page
content, names, contact details or API keys. Use invented content in tests and
examples. Keep real files in `local/`, which git ignores, and read your diff
before you commit, because the automated checks don't catch everything.

## Before you write code

- **A clear bug:** go ahead and send a fix.
- **Anything else:** open an issue first and say which audit task it helps
  with. That includes new checks, new settings and changes to a screen.
- Keep each pull request to one problem.

These are unlikely to be merged:

- a build step, a framework or a new runtime dependency
- analytics, accounts or cloud storage
- a pass or fail score for a website, or wording that says a scan proves
  conformance
- large restyles, renames or reformatting
- changes that make existing audit files unreadable

## Using AI tools

Much of Auditpad is written with AI tools, so you may use them too.

- You must understand every line you send and be able to explain it without
  asking the tool.
- Write the pull request description and your replies yourself. Translation
  tools are fine.
- If AI wrote a substantial part, say so in one line.
- If the change affects what happens in the browser, try it in a real one.
- Pull requests opened by an agent with nobody checking them will be closed.

`AGENTS.md` holds the detailed rules for coding agents, and is worth reading
before any large change.

## Set up

To change the Workbench, you only need Git and a browser:

```
git clone -c core.autocrlf=false https://github.com/dbuik1/auditpad.git
cd auditpad
git switch -c my-fix
```

Keep `core.autocrlf=false`, because some files are checked byte for byte. Work
on a branch, because the test runner compares your branch with `master` to
choose tests.

Open `index.html` to run the Workbench. For the Scanner, go to
`chrome://extensions` or `edge://extensions`, turn on **Developer mode**,
choose **Load unpacked** and pick the `extension/` folder. To send an audit from
the Scanner to your copy of the Workbench, open the copy through the
[local server](docs/DEVELOPER_TOOLS.md) and save its address, such as
`http://127.0.0.1:8000`, in the Scanner's settings under **Workbench address**.
The Scanner refuses any address it doesn't know.

To run the tests, install Node.js 22.22.2 or later in the 22 line, 24.15.0 or
later in the 24 line, or 26 or later. Then run `npm ci`.

The report kit's tests also need Python 3.11 or later. On Linux or macOS:

```
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --require-hashes -r report-kit/requirements.txt
```

On Windows, in PowerShell (use `python` if `py` isn't found):

```
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --require-hashes -r report-kit/requirements.txt
$env:FETTLE_PYTHON = "$PWD\.venv\Scripts\python.exe"
```

## Test your change

```
node tests/js/smoke_<name>.js               # one test
node tests/run_all.js --lane unit,dom       # everything that needs no browser or Python
node tests/run_all.js --changed --python    # the tests your change can reach
node tests/run_all.js --python              # everything
```

Commit before you use `--changed`. The last two commands download a test
browser if they don't find one, and the full run is long.
[Developer tools](docs/DEVELOPER_TOOLS.md) explains how to choose the browser
and run less.

Then try it by hand. For anything on screen, use it with the keyboard alone, at
200% zoom and in both the light and dark themes. Say in the pull request what
you did and what you saw. If the look changed, add a screenshot of a made-up
audit or page.

Add a test for a bug in the logic, or where a mistake could lose someone's work
or leak a key. Don't weaken or delete an existing test to make a change pass.

## Before you send it

- **Shared files.** The Scanner carries exact copies of some files in
  `app/`. Edit the file in `app/`, then run `node tools/sync-mirrors.js`.
  `node tools/sync-mirrors.js --check` confirms that they match.
  `SHARED_MODULES` in that script lists the shared code. It also copies some
  `vendor/` files and the fonts.
- **Words.** Interface text and documentation are in British English. Say what
  the person needs to do, and leave the reasons to the documentation.
- **Saved audits.** Keep stored data and export formats readable.
  `AGENTS.md` names the fields that must not change.

By contributing, you agree that your work is released under the MIT License in
`LICENSE`. Everyone taking part follows the
[code of conduct](CODE_OF_CONDUCT.md). Report security problems as
[SECURITY.md](SECURITY.md) describes, never in a public issue.
